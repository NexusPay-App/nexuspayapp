"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import jsQR from "jsqr";
import { Button } from "@/components/ui/button";
import { PayMerchantForm } from "./PayMerchantForm";
import { QrCode, X, Camera, ScanLine } from "lucide-react";
import { validateRecipientIdentifier } from "@/lib/crypto";

interface ScanPayload {
  kind: "business" | "user" | "address" | "contact" | "unknown";
  raw: string;
  businessName?: string;
  merchantId?: string;
  walletAddress?: string;
  businessType?: string;
  phoneNumber?: string;
  timestamp?: string;
  name?: string;
  email?: string;
  recipient?: string;
  label?: string;
}

interface QRCodeScannerProps {
  onClose?: () => void;
  onScanSuccess?: (data: any) => void;
  mode?: "pay" | "send";
}

function extractJsonCandidate(qrString: string): string {
  const raw = (qrString || "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  return start >= 0 && end > start ? raw.slice(start, end + 1) : raw;
}

function parseQRData(qrString: string): ScanPayload | null {
  const raw = (qrString || "").trim();
  if (!raw) return null;

  // JSON-encoded payloads (business / user / contact / wallet).
  const candidate = extractJsonCandidate(raw);
  if (candidate.startsWith("{")) {
    try {
      const data = JSON.parse(candidate);
      if (data && typeof data === "object") {
        const type = String(data.type || data.kind || "").toLowerCase();
        const walletAddress = String(
          data.walletAddress || data.wallet || data.address || data.account || "",
        ).trim();
        const merchantId = String(
          data.merchantId || data.merchant || "",
        ).trim();
        const businessName = String(
          data.businessName || data.name || data.displayName || "",
        ).trim();
        const phoneNumber = String(
          data.phoneNumber || data.phone || "",
        ).trim();
        const email = String(data.email || "").trim();
        const isBusiness =
          type.includes("business") ||
          type.includes("merchant") ||
          !!merchantId ||
          (businessName !== "" && walletAddress !== "" && !type.includes("user"));

        if (isBusiness) {
          return {
            kind: "business",
            raw,
            businessName: businessName || "Business",
            merchantId: merchantId || walletAddress,
            walletAddress,
            businessType: String(data.businessType || "business"),
            phoneNumber,
            timestamp: data.timestamp || new Date().toISOString(),
            recipient: merchantId || walletAddress,
            label: businessName || "Business",
          };
        }

        if (
          type.includes("user") ||
          type.includes("contact") ||
          phoneNumber ||
          email
        ) {
          const recipient = phoneNumber || email || walletAddress || businessName;
          return {
            kind: "user",
            raw,
            name: businessName || undefined,
            phoneNumber: phoneNumber || undefined,
            email: email || undefined,
            walletAddress: walletAddress || undefined,
            recipient: recipient || raw,
            label: businessName || phoneNumber || email || "User",
          };
        }

        if (walletAddress) {
          return {
            kind: "address",
            raw,
            walletAddress,
            recipient: walletAddress,
            label: "Wallet address",
          };
        }

        if (data.recipient || data.recipientIdentifier) {
          const recipient = String(
            data.recipient || data.recipientIdentifier,
          ).trim();
          return {
            kind: "contact",
            raw,
            recipient,
            label: recipient,
          };
        }

        // Unknown JSON: still treat the whole payload as scannable text.
        return {
          kind: "unknown",
          raw,
          recipient: raw,
          label: "QR code",
        };
      }
    } catch {
      // Fall through to non-JSON handling.
    }
  }

  // URI schemes (ethereum:, bitcoin:, solana:, stellar:, ton:, etc.)
  const uriMatch = raw.match(
    /^(?:ethereum|bitcoin|solana|stellar|ton|cosmos|litecoin):([^\?@]+)/i,
  );
  if (uriMatch) {
    const addr = uriMatch[1].replace(/^\/\//, "").trim();
    if (addr) {
      return {
        kind: "address",
        raw,
        walletAddress: addr,
        recipient: addr,
        label: "Wallet address",
      };
    }
  }

  // Plain identifier / address / phone / email.
  if (validateRecipientIdentifier(raw)) {
    const isAddress =
      /^0x[a-fA-F0-9]{40}$/.test(raw) ||
      /^[G1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw);
    return {
      kind: isAddress ? "address" : "contact",
      raw,
      recipient: raw,
      walletAddress: isAddress ? raw : undefined,
      label: isAddress ? "Wallet address" : "Contact",
    };
  }

  // Fallback: accept any compact, space-free payload so valid QRs are not
  // falsely rejected. The caller decides whether it is actionable.
  if (!raw.includes(" ") && raw.length >= 3) {
    return {
      kind: "unknown",
      raw,
      recipient: raw,
      label: "QR code",
    };
  }

  return null;
}

/** Native BarcodeDetector when available (Chrome/Android/Safari 17+). */
function getBarcodeDetector(): any | null {
  if (typeof window === "undefined") return null;
  const Ctor = (window as any).BarcodeDetector;
  if (!Ctor) return null;
  try {
    return new Ctor({ formats: ["qr_code"] });
  } catch {
    try {
      return new Ctor();
    } catch {
      return null;
    }
  }
}

export const QRCodeScanner: React.FC<QRCodeScannerProps> = ({
  onClose,
  onScanSuccess,
  mode = "pay",
}) => {
  const [phase, setPhase] = useState<"starting" | "scanning" | "error">(
    "starting",
  );
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [detected, setDetected] = useState(false);
  const [scannedData, setScannedData] = useState<ScanPayload | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const busyRef = useRef(false);
  const lastRawRef = useRef<string | null>(null);
  const lastProcessRef = useRef(0);
  const detectorRef = useRef<any | null>(null);
  const onScanSuccessRef = useRef(onScanSuccess);
  onScanSuccessRef.current = onScanSuccess;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const handleDecoded = useCallback(
    (raw: string | null) => {
      if (busyRef.current) return;
      if (!raw) {
        if (lastRawRef.current !== null) {
          lastRawRef.current = null;
          setHint("");
          setDetected(false);
        }
        return;
      }
      const parsed = parseQRData(raw);
      const currentMode = modeRef.current;
      const actionable =
        parsed !== null &&
        (currentMode === "pay"
          ? parsed.kind === "business"
          : !!parsed.recipient);

      if (!actionable) {
        if (lastRawRef.current !== raw) {
          lastRawRef.current = raw;
          const preview = raw.length > 60 ? raw.slice(0, 60) + "…" : raw;
          setHint(
            currentMode === "pay"
              ? `Not a business QR. Scanned: ${preview}`
              : `Not a recipient QR. Scanned: ${preview}`,
          );
          setDetected(false);
        }
        return;
      }

      busyRef.current = true;
      setDetected(true);
      stopCamera();

      if (currentMode === "send") {
        const recipient = parsed!.recipient || raw;
        onScanSuccessRef.current?.(recipient);
        // Allow the detected badge to flash before closing.
        window.setTimeout(() => {
          onClose?.();
        }, 250);
        return;
      }

      setScannedData(parsed);
      onScanSuccessRef.current?.(parsed);
    },
    [stopCamera, onClose],
  );

  const decodeFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) {
      rafRef.current = requestAnimationFrame(() => void decodeFrame());
      return;
    }

    const now = performance.now();
    if (now - lastProcessRef.current < 80) {
      rafRef.current = requestAnimationFrame(() => void decodeFrame());
      return;
    }
    lastProcessRef.current = now;

    if (detectorRef.current) {
      try {
        const barcodes = await detectorRef.current.detect(video);
        if (barcodes && barcodes.length) {
          handleDecoded(barcodes[0].rawValue ?? null);
          if (busyRef.current) return;
        } else {
          handleDecoded(null);
        }
      } catch {
        // Fall through to jsQR below on next frame.
      }
      rafRef.current = requestAnimationFrame(() => void decodeFrame());
      return;
    }

    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvasRef.current = canvas;
    }
    const maxDim = 480;
    const scale = Math.min(
      1,
      maxDim / Math.max(video.videoWidth, video.videoHeight),
    );
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      rafRef.current = requestAnimationFrame(() => void decodeFrame());
      return;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h);
    const code = jsQR(image.data, image.width, image.height, {
      inversionAttempts: "attemptBoth",
    });
    handleDecoded(code?.data ?? null);
    if (busyRef.current) return;
    rafRef.current = requestAnimationFrame(() => void decodeFrame());
  }, [handleDecoded]);

  const startCamera = useCallback(async () => {
    setPhase("starting");
    setError("");
    setHint("");
    setDetected(false);
    detectorRef.current = getBarcodeDetector();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      setPhase("scanning");
      rafRef.current = requestAnimationFrame(() => void decodeFrame());
    } catch (e) {
      const name = (e as DOMException)?.name;
      setError(
        name === "NotAllowedError"
          ? "Camera access is blocked. Allow camera access, then retry."
          : "Camera unavailable on this device.",
      );
      setPhase("error");
    }
  }, [decodeFrame]);

  useEffect(() => {
    void startCamera();
    return () => stopCamera();
  }, [startCamera, stopCamera]);

  if (scannedData) {
    return (
      <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
        <div className="bg-[#0A0E0E] border border-[#0795B0] rounded-lg p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-white">
                {scannedData.businessName || scannedData.label || "Scanned"}
              </h2>
              <p className="text-sm text-gray-400">
                {scannedData.merchantId || scannedData.recipient}{" "}
                {scannedData.businessType ? `· ${scannedData.businessType}` : ""}
              </p>
            </div>
            <Button
              onClick={onClose}
              variant="ghost"
              size="sm"
              className="text-gray-400 hover:text-white"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
          {scannedData.kind === "business" ? (
            <PayMerchantForm
              initialMerchantId={scannedData.merchantId || ""}
            />
          ) : (
            <div className="space-y-3 text-sm text-white/70">
              <p>Scanned recipient:</p>
              <p className="break-all font-mono text-[#39BED3]">
                {scannedData.recipient}
              </p>
              <Button
                onClick={() => {
                  if (scannedData.recipient)
                    navigator.clipboard?.writeText(scannedData.recipient);
                  onClose?.();
                }}
                className="bg-[#0795B0] hover:bg-[#0684A0] text-white"
              >
                Copy and close
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-[#0A0E0E] border border-[#0795B0] rounded-lg p-5 max-w-md w-full">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#0795B0]/20 rounded-lg">
              <QrCode className="h-5 w-5 text-[#0795B0]" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Scan QR code</h2>
              <p className="text-xs text-gray-400">
                {mode === "pay"
                  ? "Point at a business QR code"
                  : "Point at any receive / wallet QR code"}
              </p>
            </div>
          </div>
          <Button
            onClick={onClose}
            variant="ghost"
            size="sm"
            className="text-gray-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <div className="relative bg-black rounded-lg overflow-hidden aspect-square">
          <video
            ref={videoRef}
            className="w-full h-full object-cover"
            playsInline
            muted
            autoPlay
          />
          {phase === "scanning" && (
            <>
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-30">
                  {Array.from({ length: 9 }).map((_, i) => (
                    <div key={i} className="border border-white/20" />
                  ))}
                </div>
                <div
                  className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-52 h-52 transition-all ${
                    detected ? "scale-105" : ""
                  }`}
                >
                  <span className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-[#39BED3] rounded-tl-lg" />
                  <span className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-[#39BED3] rounded-tr-lg" />
                  <span className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-[#39BED3] rounded-bl-lg" />
                  <span className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-[#39BED3] rounded-br-lg" />
                  <span className="absolute left-2 right-2 h-0.5 bg-gradient-to-r from-transparent via-[#39BED3] to-transparent animate-[scanline_2s_ease-in-out_infinite]" />
                </div>
                {detected && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="bg-[#0795B0]/80 text-white text-xs font-medium px-3 py-1.5 rounded-full flex items-center gap-1.5">
                      <ScanLine size={14} /> QR detected
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
          {phase === "starting" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60">
              <Camera className="h-8 w-8 text-white/60 animate-pulse" />
            </div>
          )}
          {phase === "error" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-6 text-center">
              <p className="text-sm text-gray-300">{error}</p>
              <Button
                onClick={() => void startCamera()}
                className="bg-[#0795B0] hover:bg-[#0684A0] text-white"
                size="sm"
              >
                Try again
              </Button>
            </div>
          )}
        </div>

        <p
          className="mt-3 min-h-5 text-center text-xs text-amber-400/90"
          role="status"
        >
          {hint}
        </p>
      </div>
    </div>
  );
};