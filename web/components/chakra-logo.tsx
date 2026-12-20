import Image from "next/image";

export function ChakraLogo({ className }: { className: string }) {
  return (
    <span className={`flex items-center gap-[4%] ${className}`}>
      <Image
        src="/landing/chakra-white.svg"
        alt=""
        width={40}
        height={40}
        loading="eager"
        className="h-auto w-[24%] invert"
      />
      <Image
        src="/landing/chakra.svg"
        alt="Chakra"
        width={122}
        height={30}
        loading="eager"
        className="h-auto w-[72%]"
      />
    </span>
  );
}
