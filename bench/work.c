#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <inttypes.h>
typedef int64_t I;
static I fib(I n) {return n<2?n:fib(n-1)+fib(n-2);}
static I gcd(I a,I b){return b==0?a:gcd(b,a%b);}
static I work(I n){
    if(n<32)return fib(n);
    I t=0;
    if(n<100000) {
        for(I i=0;i<n;i++) t+=gcd(i+1,65535);
    }else{
        for(I i=0;i<n;i++){
            I x=(i*73+19)%256;
            if(x>=128)t+=x;
        }
    }
    return t;
}
int main(int argc,char **argv){
    if(argc!=2)return 2;
    printf("%" PRId64 "\n",work(strtoll(argv[1],NULL,10)));
}
