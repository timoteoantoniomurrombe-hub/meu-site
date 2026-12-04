import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pacotes com binários/WASM ou APIs nativas do Node: mantidos fora do bundle do servidor.
  serverExternalPackages: ["tesseract.js", "unpdf", "nodemailer", "qrcode", "drizzle-kit"],
};

export default nextConfig;
