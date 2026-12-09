import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#F7F8FC",
        ink: { DEFAULT: "#0B1C3F", muted: "#5B6480", faint: "#7F87A2" },
        peri: { DEFAULT: "#5B7CF0", tint: "#F1F4FE", soft: "#E3E9FD" },
        line: "#E5E8F1",
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "system-ui", "sans-serif"],
      },
      letterSpacing: {
        tightest: "-0.035em",
      },
    },
  },
  plugins: [],
};

export default config;
