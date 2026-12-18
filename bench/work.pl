use strict;
use warnings;
sub fib {my ($n)=@_;return $n<2?$n:fib($n-1)+fib($n-2)}
sub gcd {my ($a,$b)=@_;return $b==0?$a:gcd($b,$a%$b)}
sub work {
    my ($n)=@_;
    return fib($n) if $n<32;
    my $t=0;
    if($n<100000){
        for(my $i=0;$i<$n;$i++){$t+=gcd($i+1,65535)}
    }else{
        for(my $i=0;$i<$n;$i++){
            my $x=($i*73+19)%256;
            $t+=$x if $x>=128;
        }
    }
    return $t;
}
print work($ARGV[0]),"\n";
