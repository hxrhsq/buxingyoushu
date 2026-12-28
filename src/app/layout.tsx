import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "步行有数 · 每段走得动",
  description:
    "给带爸妈出游的人排半日步行路线：每段走得动。地点来自飞猪检索，坐标与步行路线经高德实测校验，到站讲解是阿里云百炼智能体的真实回复；停留时长与「已到达」为模拟。",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
