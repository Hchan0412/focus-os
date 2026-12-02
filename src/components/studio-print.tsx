import Image from "next/image";

export function StudioPrint({
  src = "/art/focus-window.webp",
}: {
  src?: string;
}) {
  return (
    <Image
      src={src}
      alt=""
      width={1080}
      height={720}
      sizes="(max-width: 600px) 85vw, 480px"
      className="studio-print"
      loading="eager"
    />
  );
}
