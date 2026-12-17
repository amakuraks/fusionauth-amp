import { NoticePage } from "@/components/page";
import { Button } from "@/components/ui/button";

export default function AccessDenied() {
  return <NoticePage eyebrow="Access denied" title="Application registration required">
    <p className="text-sm text-muted-foreground">Your FusionAuth account must be registered to the management application.</p>
    <form action="/auth/logout" method="post"><Button type="submit">Sign out</Button></form>
  </NoticePage>;
}
