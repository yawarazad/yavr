import sys

def fib(n):
    return n if n < 2 else fib(n-1) + fib(n-2)

def gcd(a, b):
    return a if b == 0 else gcd(b, a % b)

def work(n):
    if n < 40:
        return fib(n)
    t = 0
    if n < 100000:
        for i in range(n):
            t += gcd(i + 1, 65535)
    else:
        for i in range(n):
            x = (i * 73 + 19) % 101
            if x >= 40:
                t += x
    return t

print(work(int(sys.argv[1])))
