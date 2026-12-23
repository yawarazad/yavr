export const floatRuntime = String.raw`
#include <math.h>
#include <float.h>
_Static_assert(FLT_RADIX==2 && DBL_MANT_DIG==53 && DBL_MAX_EXP==1024 && DBL_MIN_EXP==-1021,
               "YAVR Float needs binary64 double");

// A rounded intermediate makes each operation observable even on machines
// that could fuse a multiply and an add into one instruction.
static double fp_checked(double value,int line) {
  volatile double rounded=value;
  if(!isfinite(rounded)) fault(line,"Float overflow");
  return rounded==0?0:rounded;
}
static double fp_add(double a,double b,int l) { return fp_checked(a+b,l); }
static double fp_sub(double a,double b,int l) { return fp_checked(a-b,l); }
static double fp_mul(double a,double b,int l) { return fp_checked(a*b,l); }
static double fp_quot(double a,double b,int l) {
  if(b==0) fault(l,"Division by zero");
  return fp_checked(a/b,l);
}
static double fp_rem(double a,double b,int l) {
  if(b==0) fault(l,"Division by zero");
  return fp_checked(fmod(a,b),l);
}
static double fp_sqrt(double a,int l) {
  if(a<0) fault(l,"Square root of a negative number");
  return sqrt(a);
}
static int64_t fp_trunc(double a,int l) {
  if(a< -0x1p63 || a>=0x1p63) fault(l,"Integer overflow");
  return (int64_t)a;
}
static int fp_digits(const char **p) {
  const char *start=*p;
  while(**p>='0' && **p<='9') (*p)++;
  return *p!=start;
}
static int fp_parse(const char *text,double *out) {
  const char *p=text;
  if(*p=='+' || *p=='-') p++;
  if(!fp_digits(&p)) return 0;
  if(*p=='.') { p++; if(!fp_digits(&p)) return 0; }
  if(*p=='e' || *p=='E') {
    p++;
    if(*p=='+' || *p=='-') p++;
    if(!fp_digits(&p)) return 0;
  }
  if(*p) return 0;
  double value=strtod(text,NULL);
  if(!isfinite(value)) return 0;
  *out=value==0?0:value;
  return 1;
}

// Find the shortest decimal that reads back as x, then use the same
// scientific-notation thresholds as the browser and standalone interpreter.
static void fp_write(char *out,double x) {
  if(x==0) { strcpy(out,"0"); return; }
  if(x<0) { *out++='-'; x=-x; }
  char text[32], digits[20];
  int binary_exp, exp=0, n=0;
  int power_of_two=frexp(x,&binary_exp)==0.5;
  for(int places=0;places<=16;places++) {
    snprintf(text,sizeof text,"%.*e",places,x);
    const char *p=text;
    n=0;
    while(*p!='e') {
      if(*p!='.') digits[n++]=*p;
      p++;
    }
    digits[n]=0;
    exp=atoi(p+1);
    if(strtod(text,NULL)==x) break;
    // At a power of two the interval can extend twice as far upwards.
    // The next higher candidate may work when the nearest one was too low.
    if(power_of_two) {
      uint64_t higher=strtoull(digits,NULL,10)+1;
      snprintf(text,sizeof text,"%" PRIu64 "e%d",higher,exp-places);
      if(strtod(text,NULL)==x) {
        n=snprintf(digits,sizeof digits,"%" PRIu64,higher);
        exp+=n-1-places;
        break;
      }
    }
  }
  while(n>1 && digits[n-1]=='0') n--;
  if(exp < -6 || exp >= 21) {
    *out++=digits[0];
    if(n>1) {
      *out++='.';
      memcpy(out,digits+1,(size_t)(n-1));
      out+=n-1;
    }
    snprintf(out,12,"e%+d",exp);
    return;
  }
  if(exp<0) {
    *out++='0'; *out++='.';
    for(int i=-1;i>exp;i--) *out++='0';
  }
  for(int i=0;i<n || i<=exp;i++) {
    if(exp>=0 && i==exp+1) *out++='.';
    *out++=i<n?digits[i]:'0';
  }
  *out=0;
}
static void fp_show(double x) {
  char text[40];
  fp_write(text,x);
  fputs(text,stdout);
}
static const char *fp_string(double x,int line) {
  char *text=allocate(40,line);
  fp_write(text,x);
  return text;
}
static const char *fp_fixed(double x,int64_t places,int line) {
  if(places<0 || places>17) fault(line,"Use 0 to 17 fractional digits");
  // Up to 309 whole digits, a sign, a point and 17 fractional digits.
  char text[330];
  snprintf(text,sizeof text,"%.*f",(int)places,x);
  const char *start=text;
  if(text[0]=='-' && !text[1+strspn(text+1,"0.")]) start++;
  char *result=allocate(strlen(start)+1,line);
  return strcpy(result,start);
}
`;

export const decimalToFloat = String.raw`
static double fp_decimal(int64_t units) {
  char text[32];
  dec_write(text,units,-1);
  return strtod(text,NULL);
}
`;
