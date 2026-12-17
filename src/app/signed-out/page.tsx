import Link from "next/link";
import { NoticePage } from "@/components/page";
import { Button } from "@/components/ui/button";

export default function SignedOutPage() {
  return <NoticePage eyebrow="Signed out" title="You are signed out">
    <p className="text-sm text-muted-foreground">Your management session has ended.</p>
    <div><Button asChild><Link href="/auth/login">Sign in again</Link></Button></div>
  </NoticePage>;
}
