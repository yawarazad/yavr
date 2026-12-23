// Json uses the same immutable, traced UTF-8 storage as Text. A scan never
// casts a number to double. The first failing byte remains at cursor.p.
export const jsonRuntime = String.raw`
typedef struct { const char *p, *error; } JCursor;
static int j_fail(JCursor *c,const char *message) {
  c->error=message;
  return 0;
}
static int j_space(char ch) {
  return ch==' ' || ch=='\n' || ch=='\r' || ch=='\t';
}
static void j_skip(JCursor *c) { while(j_space(*c->p)) c->p++; }
static int j_hex(JCursor *c,unsigned *out) {
  unsigned v=0;
  for(int i=0;i<4;i++) {
    char ch=*c->p;
    if(ch>='0' && ch<='9') v=16*v+ch-'0';
    else if(ch>='a' && ch<='f') v=16*v+ch-'a'+10;
    else if(ch>='A' && ch<='F') v=16*v+ch-'A'+10;
    else return j_fail(c,"Expected a hexadecimal digit");
    c->p++;
  }
  *out=v;
  return 1;
}
static char *j_utf8(char *to,unsigned cp) {
  if(cp<128) { *to++=(char)cp; return to; }
  if(cp<2048) *to++=(char)(192|(cp>>6));
  else {
    if(cp<65536) *to++=(char)(224|(cp>>12));
    else {
      *to++=(char)(240|(cp>>18));
      *to++=(char)(128|((cp>>12)&63));
    }
    *to++=(char)(128|((cp>>6)&63));
  }
  *to++=(char)(128|(cp&63));
  return to;
}
// Decode only for a projection into Text. A JSON escape for U+0000 is
// retained by parse/format but is not representable in a YAVR string.
static int j_string(JCursor *c,char *to) {
  c->p++;
  while(*c->p && *c->p!='"') {
    unsigned char ch=(unsigned char)*c->p;
    if(ch<32) return j_fail(c,"Unescaped control character");
    if(ch!='\\') {
      if(ch<128) {
        if(to) *to++=*c->p;
        c->p++;
        continue;
      }
      const unsigned char *s=(const unsigned char*)c->p;
      int width=ch<194 || ch>244?0:ch<224?2:ch<240?3:4;
      if(!width || (ch==224 && s[1]<160) || (ch==237 && s[1]>=160) ||
          (ch==240 && s[1]<144) || (ch==244 && s[1]>=144))
        return j_fail(c,"Invalid Unicode scalar");
      for(int k=1;k<width;k++) if((s[k]&192)!=128) return j_fail(c,"Invalid Unicode scalar");
      if(to) { memcpy(to,s,(size_t)width); to+=width; }
      c->p+=width;
      continue;
    }
    const char *escape=c->p++;
    if(*c->p!='u') {
      const char *esc="\"\\/bfnrt";
      const char *found=strchr(esc,*c->p);
      if(!*c->p || !found) return j_fail(c,"Invalid string escape");
      if(to) *to++="\"\\/\b\f\n\r\t"[found-esc];
      c->p++;
      continue;
    }
    c->p++;
    unsigned cp;
    if(!j_hex(c,&cp)) return 0;
    if(cp>=0xd800 && cp<=0xdbff) {
      if(c->p[0]!='\\' || c->p[1]!='u') return j_fail(c,"Expected a low surrogate");
      c->p+=2;
      unsigned low;
      if(!j_hex(c,&low)) return 0;
      if(low<0xdc00 || low>0xdfff) { c->p-=6; return j_fail(c,"Expected a low surrogate"); }
      cp=0x10000+((cp-0xd800)<<10)+(low-0xdc00);
    } else if(cp>=0xdc00 && cp<=0xdfff) {
      c->p=escape;
      return j_fail(c,"Unexpected low surrogate");
    }
    if(to) {
      if(!cp) return 0;
      to=j_utf8(to,cp);
    }
  }
  if(!*c->p) return j_fail(c,"Unterminated string");
  c->p++;
  if(to) *to=0;
  return 1;
}
static int j_digit(char ch) { return ch>='0' && ch<='9'; }
static int j_digits(JCursor *c) {
  if(!j_digit(*c->p)) return j_fail(c,"Expected a digit");
  do c->p++; while(j_digit(*c->p));
  return 1;
}
static int j_number(JCursor *c) {
  if(*c->p=='-') c->p++;
  if(*c->p=='0') {
    c->p++;
    if(j_digit(*c->p))return j_fail(c,"Leading zero in number");
  } else if(!j_digits(c)) return 0;
  if(*c->p=='.') { c->p++; if(!j_digits(c))return 0; }
  if(*c->p=='e' || *c->p=='E') {
    c->p++;
    if(*c->p=='+' || *c->p=='-') c->p++;
    return j_digits(c);
  }
  return 1;
}
static int j_value(JCursor *c,int depth) {
  char first=*c->p;
  if(first=='"') return j_string(c,NULL);
  if(first=='-' || j_digit(first)) return j_number(c);
  if(first=='t' || first=='f' || first=='n') {
    const char *word=first=='t'?"true":first=='f'?"false":"null";
    for(;*word;word++,c->p++) if(*word!=*c->p)
      return j_fail(c,first=='t'?"Expected true":first=='f'?"Expected false":"Expected null");
    return 1;
  }
  if(first!='[' && first!='{') return j_fail(c,"Expected a JSON value");
  if(depth==64) return j_fail(c,"JSON nesting exceeds 64 levels");
  char close=first=='['?']':'}';
  c->p++;
  j_skip(c);
  if(*c->p==close) { c->p++; return 1; }
  for(;;) {
    if(first=='{') {
      if(*c->p!='"') return j_fail(c,"Expected a quoted key");
      if(!j_string(c,NULL))return 0;
      j_skip(c);
      if(*c->p!=':')return j_fail(c,"Expected ':' after key");
      c->p++;
      j_skip(c);
    }
    if(!j_value(c,depth+1))return 0;
    j_skip(c);
    if(*c->p==close) { c->p++; return 1; }
    if(*c->p!=',')return j_fail(c,close==']'?"Expected ',' or ']'":"Expected ',' or '}'");
    c->p++;
    j_skip(c);
  }
}
static const char *j_parse(const char *s,int line,int64_t *row,int64_t *column,const char **message) {
  JCursor c={s,NULL};
  j_skip(&c);
  if(j_value(&c,0)) {
    j_skip(&c);
    if(*c.p) j_fail(&c,"Unexpected trailing input");
  }
  if(c.error) {
    *row=*column=1;
    for(const char *p=s;p<c.p;p++) {
      if(*p=='\r' || *p=='\n') {
        if(*p=='\r' && p[1]=='\n') p++;
        (*row)++; *column=1;
      } else if((*p&192)!=128) (*column)++;
    }
    *message=c.error;
    return NULL;
  }
  char *buf=allocate(strlen(s)+1,line), *out=buf;
  int quoted=0;
  while(*s) {
    if(quoted && *s=='\\') { *out++=*s++; *out++=*s++; continue; }
    if(*s=='"') quoted=!quoted;
    if(quoted || !j_space(*s)) *out++=*s;
    s++;
  }
  *out=0;
  if(text_len(buf,1)>50000)fault(line,"Text limit exceeded");
  return buf;
}
static const char *j_kind(const char *s) {
  switch(*s) {
    case '"':return "string";
    case '{':return "object";
    case '[':return "array";
    case 't':case 'f':return "boolean";
    case 'n':return "null";
    default:return "number";
  }
}
static const char *j_decode(const char *start,size_t length,int line) {
  JCursor c={start,NULL};
  char *decoded=allocate(length,line);
  return j_string(&c,decoded)?decoded:NULL;
}
// We know the input is compact and valid. Scan only the immediate members,
// with total storage proportional to the source (including decoded keys).
static int j_children(const char *s,int line,YMap *fields,int64_t *count,const char ***items) {
  if(*s!=(fields?'{':'[')) return 0;
  JCursor c={s+1,NULL};
  if(items) *items=allocate((strlen(s)/2)*sizeof(**items),line);
  while(*c.p!=']' && *c.p!='}') {
    const char *key=NULL;
    if(fields) {
      const char *start=c.p;
      if(!j_string(&c,NULL))return 0;
      key=j_decode(start,(size_t)(c.p-start),line);
      if(!key)return 0;
      c.p++;
    }
    const char *start=c.p;
    if(!j_value(&c,1)) return 0;
    const char *value=copy_span(start,(size_t)(c.p-start),line);
    if(fields) *fields=map_set(*fields,key,&value,sizeof(value),line);
    else (*items)[(*count)++]=value;
    if(*c.p==',')c.p++;
  }
  return 1;
}
static const char *j_quote(const char *s,int line) {
  size_t len=strlen(s);
  if(text_len(s,1)>49998) fault(line,"Text limit exceeded");
  char *buf=allocate(len*6+3,line), *out=buf;
  const char *esc="\"\\\b\f\n\r\t", *hex="0123456789abcdef";
  *out++='"';
  for(;*s;s++) {
    unsigned char ch=(unsigned char)*s;
    const char *found=strchr(esc,*s);
    if(found) { *out++='\\'; *out++="\"\\bfnrt"[found-esc]; }
    else if(ch<32) {
      *out++='\\'; *out++='u'; *out++='0'; *out++='0';
      *out++=hex[ch>>4]; *out++=hex[ch&15];
    } else *out++=*s;
  }
  *out++='"'; *out=0;
  if(text_len(buf,1)>50000) fault(line,"Text limit exceeded");
  // Native argv and stdin can contain malformed UTF-8. Every Json must be
  // safe to scan again, even when it was built directly from host input.
  JCursor check={buf,NULL};
  if(!j_string(&check,NULL)) fault(line,check.error);
  return buf;
}
static const char *j_build(int64_t length,const char **items,const YMap *fields,int line) {
  if(length>24999)fault(line,"Text limit exceeded");
  if(fields) {
    const YNode **nodes=map_order(*fields,line);
    items=allocate((size_t)length*sizeof(*items),line);
    int64_t units=2;
    for(int64_t i=0;i<length;i++) {
      const char *key=j_quote(nodes[i]->key,line), *value=*(const char *const *)nodes[i]->value;
      units+=text_len(key,1)+text_len(value,1)+1+(i!=0);
      if(units>50000) fault(line,"Text limit exceeded");
      items[i]=join_text(join_text(key,":",line),value,line);
    }
  }
  const char *body=join_parts(length,items,",",line);
  const char *result=join_text(join_text(fields?"{":"[",body,line),fields?"}":"]",line);
  JCursor check={result,NULL};
  if(!j_value(&check,0)) fault(line,check.error);
  return result;
}
`;
