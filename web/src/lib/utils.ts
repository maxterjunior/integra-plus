import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// La escala tipográfica de la marca (text-display, text-label-lg…) son tamaños, no colores:
// sin esto tailwind-merge las confunde con text-{color} y borra el color de los botones.
const twMerge = extendTailwindMerge({
	extend: {
		classGroups: {
			"font-size": [
				{ text: ["display", "headline-lg", "headline", "title-lg", "title", "body", "body-sm", "label-lg", "label", "label-sm"] },
			],
		},
	},
});

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
