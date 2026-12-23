// 수업을 마쳤는데 서버가 기록 저장을 거절했을 때의 화면(#127): 이유 한 줄, 다시 시도하기, 닫기(건너뛰기), 개발자에게 알리기.
// 우는 마스코트 그림이 오면 아래 img.mascotHome만 바꾸면 된다.
import { useRef, useState } from "react";
import { img } from "./assets.js";
import { FOCUS_RING } from "./focus.js";
import { FilledButton, Screen } from "./ui.jsx";

export function SaveFailed({ header, headingRef, reason, retried, onRetry, onClose, onReport }) {
  // 알리기: ""(아직) → "sending" → "sent" 또는 실패 문구. 보낸 뒤에는 버튼을 없애 같은 실패를 다시 보내지 않는다.
  const [report, setReport] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const send = async () => {
    if (busy.current) return;
    busy.current = true;
    setReport("sending");
    setError("");
    try {
      await onReport();
      setReport("sent");
    } catch (e) {
      setReport("");
      setError(`알리지 못했어요. ${e.message}`);
      busy.current = false;
    }
  };
  return (
    <Screen
      foot={640}
      footer={
        <>
          <FilledButton top={652} onClick={onRetry}>
            다시 시도하기
          </FilledButton>
          <button
            onClick={onClose}
            className="pressable absolute left-[20px] top-[718px] z-10 flex h-[56.5px] w-[362px] items-center justify-center rounded-[14px] border border-mint bg-white px-[16px] text-[17.5px] font-semibold text-mint-deep active:bg-mint-soft"
          >
            닫기(건너뛰기)
          </button>
          <div className="absolute inset-x-[20px] top-[784px] z-10 flex min-h-[44px] flex-col items-center justify-center text-center">
            {report !== "sent" && (
              <button className="text-button px-[12px] py-[10px]" onClick={send} aria-disabled={report === "sending"}>
                {report === "sending" ? "보내는 중…" : "개발자에게 알리기"}
              </button>
            )}
            <p role="status" className="text-[13px] leading-[20px] text-ink-3">
              {report === "sent" ? "개발자에게 알렸어요. 고마워요!" : ""}
            </p>
          </div>
        </>
      }
    >
      {header}
      <div className="flow no-scrollbar absolute bottom-[234px] left-0 top-[100px] flex w-full flex-col items-center overflow-y-auto px-[24px] pt-[70px] text-center">
        <img src={img.mascotHome} alt="" className="h-[140px] w-[189px] shrink-0 object-contain" />
        <h1 ref={headingRef} tabIndex={-1} className={`mt-[26px] rounded-[6px] text-[24px] font-bold leading-[34px] text-navy ${FOCUS_RING}`}>
          저장하지 못했어요
        </h1>
        <p className="mt-[8px] text-[14.5px] leading-[23px] text-ink-3">{reason}</p>
        {retried && (
          <p role="alert" className="mt-[10px] text-[13px] leading-[20px] text-gray">
            다시 시도했지만 저장하지 못했어요.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-[10px] text-[13px] leading-[20px] text-gray">
            {error}
          </p>
        )}
      </div>
    </Screen>
  );
}
