// 기다리는 동안 보여 주는 공용 화면(#126): 통통 튀는 마스코트와 그 아래 문구 한 줄.
// 저장 중·로딩 중·연결 중이 문구(label)만 바꿔 함께 쓴다. 그림을 바꿀 때는 아래 img.mascotSplash만 바꾸면 된다.
// 움직임 줄이기 설정에서는 튀지 않는다(index.css의 prefers-reduced-motion).
import { img } from "./assets.js";

export function Waiting({ label }) {
  return (
    <div className="flex flex-col items-center gap-[18px] text-center" role="status">
      <img src={img.mascotSplash} alt="" className="loop h-[136px] w-[130px] object-contain" style={{ animation: "hop 1.1s ease-in-out infinite" }} />
      <p className="text-[16px] font-semibold leading-[24px] text-navy">{label}</p>
    </div>
  );
}
