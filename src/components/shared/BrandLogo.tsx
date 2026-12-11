import Image from "next/image";

interface BrandLogoProps {
  variant?: "light" | "dark";
  className?: string;
}

export function BrandLogo({ variant = "light", className }: BrandLogoProps) {
  // Drop public/brand/booknpickle-logo-original.webp in and update src here when ready;
  // object-contain preserves exact aspect ratio without stretching or recoloring.
  const src =
    variant === "light"
      ? "/brand/booknpickle-wordmark-light.svg"
      : "/brand/booknpickle-wordmark-dark.svg";

  return (
    <Image
      src={src}
      alt="BookNPickle"
      width={210}
      height={38}
      className={className ? `${className} object-contain` : "h-8 w-auto object-contain"}
      priority
    />
  );
}
