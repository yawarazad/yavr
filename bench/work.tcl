proc fib n {
  if {$n<2} {return $n}
  expr {[fib [expr {$n-1}]]+[fib [expr {$n-2}]]}
}
proc gcd {a b} {
  if {$b==0} {return $a}
  gcd $b [expr {$a%$b}]
}
proc work n {
  if {$n<32} {return [fib $n]}
  set t 0
  if {$n<100000} {
    for {set i 0} {$i<$n} {incr i} {incr t [gcd [expr {$i+1}] 65535]}
  } else {
    for {set i 0} {$i<$n} {incr i} {
      set x [expr {($i*73+19)%256}]
      if {$x>=128} {incr t $x}
    }
  }
  return $t
}
puts [work [lindex $argv 0]]
