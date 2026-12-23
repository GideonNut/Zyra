import { redirect } from "next/navigation";

// Old bookmarks now use the active merchant session in the dashboard.
export default function SalesPage() {
  redirect("/#daily-sales");
}
