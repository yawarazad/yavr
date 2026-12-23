// Write an app as a C program that shows its page in a desktop window. The
// window comes from GTK and WebKitGTK, which are loaded when it starts, so
// building one needs only a C compiler.
function literal(text) {
  const lines = [];
  const bytes = new TextEncoder().encode(text);
  for (let at = 0; at < bytes.length; at += 1000) {
    let line = "";
    for (const b of bytes.subarray(at, at + 1000))
      line +=
        b === 34 || b === 92 || b === 63 || b < 32 || b > 126
          ? "\\" + b.toString(8).padStart(3, "0")
          : String.fromCharCode(b);
    lines.push('"' + line + '"');
  }
  return lines.join("\n");
}
function appId(name) {
  const id = name.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z]/.test(id) ? id : "app_" + id;
}
export function desktopSource(page, name) {
  const id = appId(name);
  if (id.length > 80) throw Error("Choose a shorter name with -o.");
  const words = name.replace(/[^\w .-]/g, " ");
  const label = words[0].toUpperCase() + words.slice(1);
  return `#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
static const char page[]=
${literal(page)};
static const char id[]="yavr.app.${id}",label[]=${JSON.stringify(label)};
${host}`;
}
const host = String.raw`
/* The few GTK and WebKit functions this program uses. */
#define LIST(X) \
 X(void*,gtk_application_new,(const char*,int)) \
 X(int,g_application_run,(void*,int,char**)) \
 X(void*,gtk_application_get_active_window,(void*)) \
 X(void*,gtk_application_window_new,(void*)) \
 X(void,gtk_window_present,(void*)) \
 X(void,gtk_window_set_title,(void*,const char*)) \
 X(void,gtk_window_set_default_size,(void*,int,int)) \
 X(int,gtk_window_set_default_icon_from_file,(const char*,void*)) \
 X(int,gtk_init_check,(int*,char***)) \
 X(void,gtk_container_add,(void*,void*)) \
 X(void,gtk_widget_show_all,(void*)) \
 X(void,gtk_widget_grab_focus,(void*)) \
 X(void,gtk_widget_destroy,(void*)) \
 X(void,g_set_prgname,(const char*)) \
 X(void,g_set_application_name,(const char*)) \
 X(unsigned long,g_signal_connect_data,(void*,const char*,void(*)(void),void*,void*,int)) \
 X(void*,g_object_new,(size_t,const char*,...)) \
 X(unsigned,g_timeout_add,(unsigned,int(*)(void*),void*)) \
 X(void,g_free,(void*)) \
 X(int,g_utf8_validate,(const char*,long,const char**)) \
 X(size_t,webkit_web_view_get_type,(void)) \
 X(void*,webkit_web_context_new_ephemeral,(void)) \
 X(void*,webkit_user_content_manager_new,(void)) \
 X(int,webkit_user_content_manager_register_script_message_handler,(void*,const char*)) \
 X(void,webkit_user_content_manager_add_script,(void*,void*)) \
 X(void*,webkit_user_script_new,(const char*,int,int,const char*const*,const char*const*)) \
 X(void,webkit_web_view_load_html,(void*,const char*,const char*)) \
 X(const char*,webkit_web_view_get_title,(void*)) \
 X(void,webkit_web_view_evaluate_javascript,(void*,const char*,long,const char*,const char*,void*,void*,void*)) \
 X(void*,webkit_javascript_result_get_js_value,(void*)) \
 X(void,webkit_policy_decision_ignore,(void*)) \
 X(char*,jsc_value_to_string,(void*))
#define DECLARE(type,name,args) static type (*name) args;
LIST(DECLARE)
static int load(void){
 void*gtk=dlopen("libgtk-3.so.0",RTLD_NOW|RTLD_GLOBAL),*web=dlopen("libwebkit2gtk-4.1.so.0",RTLD_NOW|RTLD_GLOBAL);
 if(!gtk||!web)return 0;
#define FIND(type,name,args) *(void**)&name=dlsym(web,#name);if(!name)*(void**)&name=dlsym(gtk,#name);if(!name)return 0;
 LIST(FIND)
 return 1;
}
static char folder[PATH_MAX],saved[PATH_MAX+32];
static void stop(const char*problem){fprintf(stderr,"%s: %s\n",label,problem);exit(1);}
/* Join parts of a path, or stop if it is too long. */
static void path(char*out,size_t size,const char*a,const char*b){if((size_t)snprintf(out,size,"%s%s",a,b)>=size)stop("The path is too long.");}
static void base(char*out,size_t size,const char*rest){
 const char*data=getenv("XDG_DATA_HOME"),*home=getenv("HOME");
 if(data&&*data=='/')path(out,size,data,rest);
 else{char local[PATH_MAX];if(!home||*home!='/')stop("Set HOME to your home folder.");path(local,sizeof local,home,"/.local/share");path(out,size,local,rest);}
}
static void folders(const char*to){
 char part[PATH_MAX+64];path(part,sizeof part,to,"");
 for(char*p=part+1;*p;p++)if(*p=='/'){*p=0;mkdir(part,0700);*p='/';}
 if(mkdir(part,0700)&&errno!=EEXIST)stop("Cannot create its folder.");
}
/* Replace a file completely or not at all. */
static int replace(const char*to,const char*data,size_t size,mode_t mode){
 char fresh[PATH_MAX+64];path(fresh,sizeof fresh,to,".new");unlink(fresh);
 int fd=open(fresh,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,mode);if(fd<0)return 0;
 while(size){ssize_t n=write(fd,data,size);if(n<0){if(errno==EINTR)continue;break;}data+=n;size-=(size_t)n;}
 int good=!size&&!fsync(fd);if(close(fd))good=0;
 if(good&&!rename(fresh,to))return 1;
 unlink(fresh);return 0;
}
/* The whole file, or NULL with errno set. */
static char*slurp(const char*from,size_t*size){
 FILE*f=fopen(from,"rbe");if(!f)return NULL;
 char*data=NULL;size_t used=0,room=0;
 for(;;){
  if(used+1>=room){room=room?room*2:65536;char*more=realloc(data,room);if(!more){free(data);fclose(f);errno=ENOMEM;return NULL;}data=more;}
  size_t n=fread(data+used,1,room-used-1,f);used+=n;if(!n)break;
 }
 if(ferror(f)){free(data);fclose(f);errno=EIO;return NULL;}
 fclose(f);data[used]=0;*size=used;return data;
}
static char entry[PATH_MAX+64],icon[PATH_MAX+64],copy[PATH_MAX+64];
static void places(void){char rest[256];snprintf(rest,sizeof rest,"/applications/%s.desktop",id);base(entry,sizeof entry,rest);path(icon,sizeof icon,folder,"/icon.svg");path(copy,sizeof copy,folder,"/app");}
static void install(void){
 char exec[2*PATH_MAX],text[3*PATH_MAX],apps[PATH_MAX];size_t size,n=0;
 places();folders(folder);base(apps,sizeof apps,"/applications");folders(apps);
 for(const char*p=copy;*p;p++){
  if((unsigned char)*p<32)stop("The path has a control character.");
  /* Desktop files unquote this twice. */
  if(strchr("\"\x60$",*p)){exec[n++]='\\';exec[n++]='\\';}
  else if(*p=='\\'){exec[n++]='\\';exec[n++]='\\';exec[n++]='\\';}
  else if(*p=='%')exec[n++]='%';
  exec[n++]=*p;
  if(n+8>sizeof exec)stop("The path is too long.");
 }
 exec[n]=0;
 char*self=slurp("/proc/self/exe",&size);
 if(!self||!replace(copy,self,size,0700))stop("Cannot copy the app.");
 free(self);
 n=(size_t)snprintf(text,sizeof text,"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\"><rect width=\"64\" height=\"64\" rx=\"14\" fill=\"#b93608\"/><text x=\"32\" y=\"45\" font-family=\"sans-serif\" font-size=\"38\" font-weight=\"bold\" text-anchor=\"middle\" fill=\"#fff\">%c</text></svg>\n",(*label>='a'&&*label<='z')?*label-32:*label);
 if(!replace(icon,text,n,0600))stop("Cannot write its icon.");
 n=(size_t)snprintf(text,sizeof text,"[Desktop Entry]\nType=Application\nName=%s\nExec=\"%s\"\nIcon=%s\nTerminal=false\nStartupWMClass=%s\nX-YAVR-App=true\n",label,exec,icon,id);
 if(n>=sizeof text||!replace(entry,text,n,0600))stop("Cannot add it to your apps.");
 printf("Installed %s. Find it with your other apps.\n",label);
}
static void uninstall(void){
 places();int found=!unlink(entry);if(!unlink(copy))found=1;unlink(icon);
 if(!found)stop("It is not installed.");
 printf("Removed %s.\n",label);
 if(!access(saved,F_OK))printf("Your saved data is still in %s\n",saved);
 else rmdir(folder);
}
static void*window,*view;static int ready,leaving;
static int gone(void*unused){(void)unused;if(window){void*w=window;window=NULL;gtk_widget_destroy(w);}return 0;}
/* The page sends s and the text to save, or q when it has saved everything. */
static void message(void*manager,void*result,void*unused){
 (void)manager;(void)unused;
 char*text=jsc_value_to_string(webkit_javascript_result_get_js_value(result));
 if(text&&*text=='s'&&!replace(saved,text+1,strlen(text+1),0600))
  webkit_web_view_evaluate_javascript(view,"yavrHost.failed()",-1,NULL,NULL,NULL,NULL,NULL);
 if(text&&*text=='q'&&leaving)g_timeout_add(0,gone,NULL);
 g_free(text);
}
static int closing(void*w,void*e,void*unused){
 (void)w;(void)e;(void)unused;if(leaving||!ready)return 0;
 leaving=1;webkit_web_view_evaluate_javascript(view,"yavrHost.leave()",-1,NULL,NULL,NULL,NULL,NULL);
 g_timeout_add(1000,gone,NULL);return 1;
}
static void changed(void*v,int event,void*unused){(void)v;(void)unused;if(event==3)ready=1;}
static void titled(void*v,void*spec,void*unused){(void)spec;(void)unused;const char*t=webkit_web_view_get_title(v);if(window&&t&&*t)gtk_window_set_title(window,t);}
/* Only the app's own page may open here, and only once. */
static int decide(void*v,void*decision,int type,void*unused){(void)v;(void)type;(void)unused;if(!ready)return 0;webkit_policy_decision_ignore(decision);return 1;}
static void crashed(void*v,int why,void*unused){(void)v;(void)why;(void)unused;fprintf(stderr,"%s: The page stopped. Your last save is in %s\n",label,saved);ready=0;gone(NULL);}
static void on(void*object,const char*signal,void(*call)(void)){g_signal_connect_data(object,signal,call,NULL,NULL,0);}
static void activate(void*app,void*unused){
 (void)unused;
 if(window){gtk_window_present(window);return;}
 size_t size=0;char*text=slurp(saved,&size);
 if(!text){if(errno!=ENOENT)stop("Cannot read the saved data. It was left as it is.");text=calloc(1,1);if(!text)stop("Out of memory.");}
 if(strlen(text)!=size||!g_utf8_validate(text,(long)size,NULL))stop("The saved data is damaged. It was left as it is.");
 char*script=malloc(size*6+64),*out=script;if(!script)stop("Out of memory.");
 out+=sprintf(out,"window.yavrHost={saved:\"");
 for(char*p=text;*p;p++){unsigned char c=(unsigned char)*p;if(c<32||c=='"'||c=='\\'||c=='<')out+=sprintf(out,"\\u%04x",c);else *out++=*p;}
 strcpy(out,"\"};");free(text);
 void*manager=webkit_user_content_manager_new();
 webkit_user_content_manager_register_script_message_handler(manager,"yavr");
 webkit_user_content_manager_add_script(manager,webkit_user_script_new(script,1,0,NULL,NULL));free(script);
 on(manager,"script-message-received::yavr",(void(*)(void))message);
 view=g_object_new(webkit_web_view_get_type(),"user-content-manager",manager,"web-context",webkit_web_context_new_ephemeral(),NULL);
 window=gtk_application_window_new(app);
 gtk_window_set_title(window,label);gtk_window_set_default_size(window,480,760);
 on(view,"notify::title",(void(*)(void))titled);on(view,"load-changed",(void(*)(void))changed);
 on(view,"decide-policy",(void(*)(void))decide);on(view,"web-process-terminated",(void(*)(void))crashed);
 on(window,"delete-event",(void(*)(void))closing);
 gtk_container_add(window,view);webkit_web_view_load_html(view,page,NULL);
 gtk_widget_show_all(window);gtk_widget_grab_focus(view);
}
int main(int argc,char**argv){
 char rest[256];snprintf(rest,sizeof rest,"/yavr-apps/%s",id+9);
 base(folder,sizeof folder,rest);path(saved,sizeof saved,folder,"/saved.txt");
 if(argc==2&&!strcmp(argv[1],"--install")){install();return 0;}
 if(argc==2&&!strcmp(argv[1],"--uninstall")){uninstall();return 0;}
 if(argc>1){printf("Run %s without arguments to open it.\n  --install    add it to your apps\n  --uninstall  remove it and keep your saved data\n",argv[0]);return strcmp(argv[1],"--help")?2:0;}
 if(!load())stop("Install GTK 3 and WebKitGTK to open its window. On Ubuntu and Debian the package is libwebkit2gtk-4.1-0.");
 g_set_prgname(id);g_set_application_name(label);
 if(!gtk_init_check(NULL,NULL))stop("Open it from a desktop session.");
 folders(folder);places();if(!access(icon,R_OK))gtk_window_set_default_icon_from_file(icon,NULL);
 void*app=gtk_application_new(id,0);on(app,"activate",(void(*)(void))activate);
 return g_application_run(app,1,argv);
}
`;
