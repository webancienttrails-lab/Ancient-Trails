"use client";

import { getImageProps, type ImageProps } from "next/image";
import { useState, useSyncExternalStore } from "react";
import { defaultSiteLogo, getSiteLogoSnapshot, subscribeSiteLogo } from "@/lib/site-logo";

export function SiteLogo(props: Omit<ImageProps, "src">) {
  const source = useSyncExternalStore(subscribeSiteLogo, getSiteLogoSnapshot, () => defaultSiteLogo);
  const [failed, setFailed] = useState("");
  const { props: imageProps } = getImageProps({
    ...props,
    src: source === failed ? defaultSiteLogo : source,
    unoptimized: true,
    style: { objectFit: "contain", height: "auto", maxHeight: props.height ? Number(props.height) : undefined, ...props.style },
    onError: event => { setFailed(source); props.onError?.(event); },
  });

  // Uploaded logos have arbitrary proportions. Keep the existing responsive sizing
  // without Image's fixed-dimension warning when the maximum height is reached.
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...imageProps} alt={props.alt} />;
}
