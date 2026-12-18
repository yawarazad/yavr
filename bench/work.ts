declare const process: { argv: string[] };
function fib(n: number): number {
  return n < 2 ? n : fib(n - 1) + fib(n - 2);
}
function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}
function work(n: number): number {
  if (n < 32) return fib(n);
  let t = 0;
  if (n < 100000) {
    for (let i = 0; i < n; i++) t += gcd(i + 1, 65535);
  } else {
    for (let i = 0; i < n; i++) {
      const x = (i * 73 + 19) % 256;
      if (x >= 128) t += x;
    }
  }
  return t;
}
console.log(work(Number(process.argv[2])));
