/**
 * 동시에 실행할 일의 수를 제한한다. 넘치면 먼저 부른 순서대로 기다린다.
 * maxHoldMs: 이 시간이 지나도 끝나지 않는 일은 자리를 비워 줌 (응답 없는 요청 하나가 뒤의 일을 계속 막지 않게. 그 일 자체는 취소하지 않음)
 */
export function createLimiter(max: number, maxHoldMs?: number): <T>(run: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: Array<() => void> = [];
  const next = () => {
    if (active >= max) return;
    const start = waiting.shift();
    if (!start) return;
    active++;
    start();
  };
  return <T>(run: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        let held = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const release = () => {
          if (!held) return;
          held = false;
          clearTimeout(timer);
          active--;
          next();
        };
        if (maxHoldMs) timer = setTimeout(release, maxHoldMs);
        // run이 바로 던져도 자리를 돌려주게 then 안에서 부름
        Promise.resolve().then(run).then(resolve, reject).finally(release);
      });
      next();
    });
}
