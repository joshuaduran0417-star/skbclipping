import { AccountSettings } from "@/components/account-settings";
import { noIndexMetadata } from "@/lib/seo";

export const metadata = noIndexMetadata;

export default function AccountSettingsPage() {
  return <AccountSettings />;
}
