program work
use iso_fortran_env, only: int64
implicit none
integer(int64) :: n,i,t,x
character(40) :: arg
call get_command_argument(1,arg)
read(arg,*) n
t=0
if (n<32) then
 t=fib(n)
else if(n<100000) then
 do i=0,n-1
  t=t+gcd(i+1,65535_int64)
 end do
else
 do i=0,n-1
  x=mod(i*73+19,256_int64)
  if(x>=128)t=t+x
 end do
end if
print '(i0)',t
contains
recursive function fib(a) result(r)
integer(int64),intent(in)::a
integer(int64)::r
if(a<2)then
 r=a
else
 r=fib(a-1)+fib(a-2)
end if
end function
recursive function gcd(a,b) result(r)
integer(int64),intent(in)::a,b
integer(int64)::r
if(b==0)then
 r=a
else
 r=gcd(b,mod(a,b))
end if
end function
end program
