package main

import (
	"fmt"
	"os"
	"strconv"
)

func fib(n int64) int64 {
	if n < 2 {
		return n
	}
	return fib(n-1) + fib(n-2)
}
func gcd(a, b int64) int64 {
	if b == 0 {
		return a
	}
	return gcd(b, a%b)
}
func work(n int64) int64 {
	if n < 32 {
		return fib(n)
	}
	var t int64
	if n < 100000 {
		for i := int64(0); i < n; i++ {
			t += gcd(i+1, 65535)
		}
	} else {
		for i := int64(0); i < n; i++ {
			x := (i*73 + 19) % 256
			if x >= 128 {
				t += x
			}
		}
	}
	return t
}
func main() { n, _ := strconv.ParseInt(os.Args[1], 10, 64); fmt.Println(work(n)) }
