program Work;
function fib(n:int64):int64;
begin
 if n<2 then fib:=n else fib:=fib(n-1)+fib(n-2)
end;
function gcd(a,b:int64):int64;
begin
 if b=0 then gcd:=a else gcd:=gcd(b,a mod b)
end;
var i,t,x,n:int64;
begin
 val(paramstr(1),n);
 t:=0;
 if n<32 then t:=fib(n)
 else if n<100000 then begin
  for i:=0 to n-1 do t:=t+gcd(i+1,65535)
 end else begin
  for i:=0 to n-1 do begin
   x:=(i*73+19) mod 256;
   if x>=128 then t:=t+x
  end
 end;
 writeln(t)
end.
