public class Work {
    static long fib(long n){return n<2?n:fib(n-1)+fib(n-2);}
    static long gcd(long a,long b){return b==0?a:gcd(b,a%b);}
    static long work(long n){
        if(n<32)return fib(n);
        long t=0;
        if(n<100000){
            for(long i=0;i<n;i++)t+=gcd(i+1,65535);
        }else{
            for(long i=0;i<n;i++){
                long x=(i*73+19)%256;
                if(x>=128)t+=x;
            }
        }
        return t;
    }
    public static void main(String[] args){System.out.println(work(Long.parseLong(args[0])));}
}
