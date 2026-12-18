fn fib(n:i64)->i64 {if n<2 {n} else {fib(n-1)+fib(n-2)}}
fn gcd(a:i64,b:i64)->i64 {if b==0 {a} else {gcd(b,a%b)}}
fn work(n:i64)->i64 {
    if n<32 {return fib(n)}
    let mut t=0;
    if n<100000 {
        for i in 0..n { t+=gcd(i+1,65535); }
    }else{
        for i in 0..n {
            let x=(i*73+19)%256;
            if x>=128 {t+=x;}
        }
    }
    t
}
fn main(){println!("{}",work(std::env::args().nth(1).unwrap().parse().unwrap()));}
