import AuthGuard from "@/components/auth/AuthGuard";
import EarnScreen from "@/components/earn/EarnScreen";

export default function EarnPage() {
  // Same gate as /transactions and /stocks: Earn needs a signed-in account.
  return (
    <AuthGuard>
      <EarnScreen />
    </AuthGuard>
  );
}
