import { Clock, Mail, MapPin } from "lucide-react";
import { SUPPORT_ADDRESS, SUPPORT_EMAIL, SUPPORT_HOURS, supportMailto } from "@/lib/support-contact";

/** TrackMarg's own contact details: email, hours and address. */
export function SupportContact() {
  const icon = "flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary-text";
  return (
    <dl className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className={icon}><Mail aria-hidden className="size-5" /></span>
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">Email</dt>
          <dd>
            <a href={supportMailto("Help with TrackMarg")} className="font-semibold break-all text-primary-text underline underline-offset-4">
              {SUPPORT_EMAIL}
            </a>
          </dd>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className={icon}><Clock aria-hidden className="size-5" /></span>
        <div>
          <dt className="text-sm text-muted-foreground">Support hours</dt>
          <dd className="font-semibold">{SUPPORT_HOURS}</dd>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className={icon}><MapPin aria-hidden className="size-5" /></span>
        <div>
          <dt className="text-sm text-muted-foreground">Address</dt>
          <dd className="font-semibold">{SUPPORT_ADDRESS}</dd>
        </div>
      </div>
    </dl>
  );
}
