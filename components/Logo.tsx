import { PhilippinePeso } from "lucide-react";
import Link from "next/link";
import React from "react";

function Logo() {
  return (
    <Link href="/" className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md font-semibold tracking-tight hover:text-muted-foreground" translate="no">
      <PhilippinePeso aria-hidden="true" className="size-5" strokeWidth={1.75} />
      PennyWise
    </Link>
  );
}

export default Logo;
