let rec fib n = if n < 2 then n else fib (n-1) + fib (n-2)
let rec gcd a b = if b=0 then a else gcd b (a mod b)
let work n =
  if n<32 then fib n else
  let t = ref 0 in
  (if n<100000 then
    for i=0 to n-1 do t := !t + gcd (i+1) 65535 done
  else
    for i=0 to n-1 do
      let x = (i*73+19) mod 256 in
      if x>=128 then t := !t+x
    done);
  !t
let () = print_endline (string_of_int (work (int_of_string Sys.argv.(1))))
