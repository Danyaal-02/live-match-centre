import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        pitch: {
          950: "#07110d",
          900: "#0c1c16",
          800: "#122b22",
          700: "#1a3d30",
        },
      },
    },
  },
  plugins: [],
};

export default config;
