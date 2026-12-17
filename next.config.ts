import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Excel libraries read and write zip streams with Node APIs; load them with native require.
  serverExternalPackages: ["read-excel-file", "write-excel-file"],
};

export default nextConfig;
