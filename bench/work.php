<?php
function fib($n){return $n<2?$n:fib($n-1)+fib($n-2);}
function gcd($a,$b){return $b==0?$a:gcd($b,$a%$b);}
function work($n){
    if($n<32)return fib($n);
    $t=0;
    if($n<100000){
        for($i=0;$i<$n;$i++)$t+=gcd($i+1,65535);
    }else{
        for($i=0;$i<$n;$i++){
            $x=($i*73+19)%256;
            if($x>=128)$t+=$x;
        }
    }
    return $t;
}
echo work(intval($argv[1])),"\n";
