import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

const apiProxy = {
  target: process.env.API_TARGET || `http://127.0.0.1:${process.env.API_PORT || 8000}`,
  // 인증의 Origin 검사·콜백 주소에는 브라우저에서 보낸 Host가 필요하다.
  changeOrigin: false,
};
export default defineConfig({
  plugins: [tailwindcss()],
  // 저장 실패 알리기(#127)에 함께 보내는 앱 버전. Vercel이 빌드할 때 넣어 주는 커밋 번호 앞 7자리이고, 로컬에서는 dev다.
  define: { __APP_VERSION__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "dev") },
  server: { host: "127.0.0.1", proxy: { "/api": apiProxy } },
  preview: { host: "127.0.0.1", proxy: { "/api": apiProxy } },
});
