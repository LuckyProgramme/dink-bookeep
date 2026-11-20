import Image from "next/image";

export function BrandLogo({ variant = "light" }: { variant?: "light" | "dark" }) {
  const src =
    variant === "light"
      ? "/brand/dinkvision-wordmark.svg"
      : "/brand/dinkvision-wordmark-dark.svg";

  return (
    <Image
      src={src}
      alt="DinkVision"
      width={180}
      height={34}
      className="h-8 w-auto"
      priority
    />
  );
}
