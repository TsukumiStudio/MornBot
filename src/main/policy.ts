export function mask(s: string) {
  return s.replace(
    /https?:\/\/\S+|AIza[\w-]+|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]+|(?:bearer|password|token|api[_-]?key|パスワード)[\s:=]+\S+/gi,
    "[非表示]",
  );
}
export function allowed(
  day: number,
  month: number,
  dailyCalls: number,
  monthlyCalls: number,
  recent: number,
  amount = 6000,
) {
  return (
    day + amount <= 3000000 &&
    month + amount <= 70000000 &&
    dailyCalls < 1500 &&
    monthlyCalls < 40000 &&
    recent < 10
  );
}
export function cost(input: number, output: number) {
  return Math.ceil(input * 0.3 + output * 2.5);
}
