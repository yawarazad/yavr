def fib(n)
  n < 2 ? n : fib(n-1) + fib(n-2)
end
def gcd(a,b)
  b == 0 ? a : gcd(b,a%b)
end
def work(n)
  return fib(n) if n < 32
  t = 0
  if n < 100000
    n.times {|i| t += gcd(i+1,65535)}
  else
    n.times do |i|
      x = (i*73+19)%256
      t += x if x >= 128
    end
  end
  t
end
puts work(ARGV[0].to_i)
