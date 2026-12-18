"""Private Linux source-launcher subprocess. Input is a stream of checked scalar calls."""
import ctypes as c
import signal
import sys


def run():
    signal.signal(signal.SIGALRM, signal.SIG_DFL)
    limit = int(sys.argv[2]) / 1000
    try:
        module = c.CDLL(sys.argv[1])
    except OSError:
        print("!load-failed")
        return
    for line in sys.stdin:
        name, count, *args = line.split()
        n = int(count)
        if len(args) != n or n > 64:
            print("!invalid-arguments")
            return
        try:
            call = getattr(module, "YavrProbe_" + name)
        except AttributeError:
            print("!missing-export")
            return
        call.argtypes = [c.c_int, c.POINTER(c.c_int64), c.POINTER(c.c_int64)]
        call.restype = c.c_int32
        values = (c.c_int64 * n)(*map(int, args))
        output = c.c_int64()
        signal.setitimer(signal.ITIMER_REAL, limit)
        status = call(n, values, c.byref(output))
        signal.setitimer(signal.ITIMER_REAL, 0)
        if status:
            print("!arithmetic" if status == 1 else "!invalid-arguments")
            return
        print(output.value, flush=True)


if __name__ == "__main__":
    run()
