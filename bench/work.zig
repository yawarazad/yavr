const std = @import("std");
fn fib(n: i64) i64 {
    return if (n < 2) n else fib(n - 1) + fib(n - 2);
}
fn gcd(a: i64, b: i64) i64 {
    return if (b == 0) a else gcd(b, @mod(a, b));
}
fn work(n: i64) i64 {
    if (n < 32) return fib(n);
    var t: i64 = 0;
    var i: i64 = 0;
    if (n < 100000) {
        while (i < n) : (i += 1) t += gcd(i + 1, 65535);
    } else {
        while (i < n) : (i += 1) {
            const x = @mod(i * 73 + 19, 256);
            if (x >= 128) t += x;
        }
    }
    return t;
}
pub fn main() !void {
    var args = std.process.args();
    _ = args.skip();
    const n = try std.fmt.parseInt(i64, args.next().?, 10);
    try std.io.getStdOut().writer().print("{d}\n", .{work(n)});
}
