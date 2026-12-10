"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

export default function LguSidebarLink(props: ComponentProps<typeof Link>) {
  const { onClick, ...linkProps } = props;

  return (
    <Link
      {...linkProps}
      prefetch={false}
      onClick={(event) => {
        onClick?.(event);
        const navToggle = document.getElementById("admin-nav-toggle");
        if (navToggle instanceof HTMLInputElement) navToggle.checked = false;
      }}
    />
  );
}
