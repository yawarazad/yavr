local function fib(n)
  if n<2 then return n end
  return fib(n-1)+fib(n-2)
end
local function gcd(a,b)
  if b==0 then return a end
  return gcd(b,a%b)
end
local function work(n)
  if n<32 then return fib(n) end
  local t=0
  if n<100000 then
    for i=0,n-1 do t=t+gcd(i+1,65535) end
  else
    for i=0,n-1 do
      local x=(i*73+19)%256
      if x>=128 then t=t+x end
    end
  end
  return t
end
print(work(tonumber(arg[1])))
