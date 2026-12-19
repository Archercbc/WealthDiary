import { ImageResponse } from "next/og";
import { BRAND_MARK_SRC } from "@/lib/brandMark";

// iPhone 加到主畫面用的圖示：iOS 不吃 SVG，所以輸出 180px PNG；名稱由 appleWebApp.title 顯示在圖示下方
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element -- ImageResponse 只吃一般 img
    <img src={BRAND_MARK_SRC} width={180} height={180} alt="" />,
    { ...size }
  );
}
