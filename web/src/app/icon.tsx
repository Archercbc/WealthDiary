import { ImageResponse } from "next/og";
import { BRAND_MARK_SRC } from "@/lib/brandMark";

// 瀏覽器分頁小圖示：不放 archer 字樣，32px 放字會糊掉
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    // eslint-disable-next-line @next/next/no-img-element -- ImageResponse 只吃一般 img
    <img src={BRAND_MARK_SRC} width={32} height={32} alt="" />,
    { ...size }
  );
}
