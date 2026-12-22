import Image from "next/image";
import logo from "../pictures/logo.png";

export function LhMark({ className = "" }: { className?: string }) {
	return (
		<Image
			src={logo}
			alt=""
			aria-hidden="true"
			className={className}
			style={{ objectFit: "contain" }}
		/>
	);
}
