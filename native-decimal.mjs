// Store signed millionths. A product of two int64_t values always fits
// in a signed 128-bit intermediate, including INT64_MIN * INT64_MIN.
export const decimalRuntime = String.raw`
typedef __int128 dec_wide;
static int64_t dec_checked(dec_wide n,int line) {
  if(n<INT64_MIN || n>INT64_MAX) fault(line,"Decimal overflow");
  return (int64_t)n;
}
static dec_wide dec_nearest(dec_wide a,dec_wide b) {
  dec_wide q=a/b, r=a%b;
  if(2*(r<0?-r:r)<(b<0?-b:b)) return q;
  return q+((a<0)==(b<0)?1:-1);
}
static int64_t dec_add(int64_t a,int64_t b,int l) {
  return dec_checked((dec_wide)a+b,l);
}
static int64_t dec_sub(int64_t a,int64_t b,int l) {
  return dec_checked((dec_wide)a-b,l);
}
static int64_t dec_mul(int64_t a,int64_t b,int l) {
  return dec_checked(dec_nearest((dec_wide)a*b,1000000),l);
}
static int64_t dec_quot(int64_t a,int64_t b,int l) {
  if(!b) fault(l,"Division by zero");
  return dec_checked(dec_nearest((dec_wide)a*1000000,b),l);
}
static int64_t dec_round(int64_t n,int64_t places,int line) {
  if(places<0 || places>6) fault(line,"Use 0 to 6 decimal places");
  int64_t factor=1;
  for(int i=6;i>places;i--) factor*=10;
  return dec_checked(dec_nearest(n,factor)*factor,line);
}
static int dec_parse(const char *p,int64_t *out) {
  int negative=*p=='-';
  if(negative || *p=='+') p++;
  if(*p<'0' || *p>'9') return 0;
  dec_wide n=0;
  while(*p>='0' && *p<='9') {
    n=n*10+(*p++-'0');
    if(n>INT64_MAX/1000000) return 0;
  }
  int remaining=6;
  if(*p=='.') {
    p++;
    while(remaining && *p>='0' && *p<='9') {
      n=n*10+(*p++-'0');
      remaining--;
    }
    if(remaining==6) return 0;
  }
  if(*p) return 0;
  while(remaining--) n*=10;
  if(negative) n=-n;
  if(n<INT64_MIN || n>INT64_MAX) return 0;
  *out=(int64_t)n;
  return 1;
}
// places == -1 selects canonical display with at least one fractional digit.
// Fixed-place callers round and validate the precision first.
static void dec_write(char *out,int64_t n,int64_t places) {
  uint64_t mag=n<0?(uint64_t)(-(dec_wide)n):(uint64_t)n;
  snprintf(out,32,"%s%" PRIu64 ".%06" PRIu64,n<0?"-":"",mag/1000000,mag%1000000);
  char *dot=strchr(out,'.');
  if(places<0) {
    char *end=dot+7;
    while(end>dot+2 && end[-1]=='0') --end;
    *end=0;
  } else dot[places?places+1:0]=0;
}
static void dec_show(int64_t n) {
  char buf[32];
  dec_write(buf,n,-1);
  fputs(buf,stdout);
}
static const char *dec_string(int64_t n,int64_t places,int line) {
  char *out=allocate(32,line);
  dec_write(out,n,places);
  return out;
}
`;
