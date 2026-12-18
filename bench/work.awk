function fib(n) {return n<2?n:fib(n-1)+fib(n-2)}
function gcd(a,b) {return b==0?a:gcd(b,a%b)}
BEGIN {
    n=ARGV[1]+0
    t=0
    if(n<32) t=fib(n)
    else if(n<100000) {
        for(i=0;i<n;i++) t+=gcd(i+1,65535)
    }else{
        for(i=0;i<n;i++){
            x=(i*73+19)%256
            if(x>=128)t+=x
        }
    }
    printf "%.0f\n",t
    exit
}
