// Shows a YAVR app on an iPhone or iPad. The page is app.html beside this
// program. Made by YAVR, and built again each time the project is.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

@interface Host : UIViewController <WKScriptMessageHandler, WKNavigationDelegate>
@property(nonatomic) WKWebView *web;
@property(nonatomic) NSURL *saved;
@property(nonatomic) BOOL ready;
@end

@implementation Host
- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = UIColor.systemBackgroundColor;
  NSFileManager *files = NSFileManager.defaultManager;
  NSURL *folder = [files URLForDirectory:NSApplicationSupportDirectory inDomain:NSUserDomainMask
                       appropriateForURL:nil create:YES error:nil];
  self.saved = [folder URLByAppendingPathComponent:@"saved.txt"];
  NSString *text = @"";
  if ([files fileExistsAtPath:self.saved.path]) {
    NSData *data = [NSData dataWithContentsOfURL:self.saved];
    text = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
  }
  if (!text) {
    UILabel *problem = [[UILabel alloc] initWithFrame:self.view.bounds];
    problem.text = @"The saved data cannot be read. It was left as it is.";
    problem.numberOfLines = 0;
    problem.textAlignment = NSTextAlignmentCenter;
    problem.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self.view addSubview:problem];
    return;
  }
  // The saved text goes in before the page runs. JSON quotes it safely.
  NSData *quoted = [NSJSONSerialization dataWithJSONObject:@[ text ] options:0 error:nil];
  NSString *script = [NSString stringWithFormat:@"window.yavrHost={saved:%@[0]};",
                      [[NSString alloc] initWithData:quoted encoding:NSUTF8StringEncoding]];
  WKWebViewConfiguration *settings = [WKWebViewConfiguration new];
  settings.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  [settings.userContentController addScriptMessageHandler:self name:@"yavr"];
  [settings.userContentController addUserScript:[[WKUserScript alloc] initWithSource:script
      injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
  self.web = [[WKWebView alloc] initWithFrame:CGRectZero configuration:settings];
  self.web.navigationDelegate = self;
  self.web.opaque = NO;
  self.web.backgroundColor = UIColor.systemBackgroundColor;
  self.web.translatesAutoresizingMaskIntoConstraints = NO;
  [self.view addSubview:self.web];
  // Stay clear of the camera, the home bar and the keyboard.
  UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
  [NSLayoutConstraint activateConstraints:@[
    [self.web.topAnchor constraintEqualToAnchor:safe.topAnchor],
    [self.web.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
    [self.web.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
    [self.web.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],
  ]];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(leave)
      name:UISceneWillDeactivateNotification object:nil];
  [self open];
}
- (void)open {
  self.ready = NO;
  NSURL *page = [NSBundle.mainBundle URLForResource:@"app" withExtension:@"html"];
  NSString *html = [NSString stringWithContentsOfURL:page encoding:NSUTF8StringEncoding error:nil];
  [self.web loadHTMLString:html baseURL:nil];
}
// Save now. The app may be closed while it is in the background.
- (void)leave {
  if (!self.ready) return;
  UIApplication *app = UIApplication.sharedApplication;
  __block UIBackgroundTaskIdentifier task = [app beginBackgroundTaskWithExpirationHandler:^{
    [app endBackgroundTask:task];
    task = UIBackgroundTaskInvalid;
  }];
  [self.web evaluateJavaScript:@"yavrHost.leave()" completionHandler:^(id result, NSError *error) {
    [app endBackgroundTask:task];
    task = UIBackgroundTaskInvalid;
  }];
}
// The page sends s and the text to save, or q when it has saved everything.
- (void)userContentController:(WKUserContentController *)manager didReceiveScriptMessage:(WKScriptMessage *)message {
  NSString *text = message.body;
  if (![text isKindOfClass:NSString.class] || ![text hasPrefix:@"s"]) return;
  if (![[text substringFromIndex:1] writeToURL:self.saved atomically:YES encoding:NSUTF8StringEncoding error:nil])
    [self.web evaluateJavaScript:@"yavrHost.failed()" completionHandler:nil];
}
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation { self.ready = YES; }
// Only the app's own page may open here, and only once.
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))answer {
  answer(self.ready ? WKNavigationActionPolicyCancel : WKNavigationActionPolicyAllow);
}
// The system may stop the page of an app in the background. Start it from the
// last save.
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
  self.ready = NO;
  self.view.window.rootViewController = [Host new];
}
@end

@interface Scene : UIResponder <UIWindowSceneDelegate>
@property(nonatomic) UIWindow *window;
@end
@implementation Scene
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
  self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
  self.window.rootViewController = [Host new];
  [self.window makeKeyAndVisible];
}
@end

@interface App : UIResponder <UIApplicationDelegate>
@end
@implementation App
- (UISceneConfiguration *)application:(UIApplication *)application
    configurationForConnectingSceneSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
  UISceneConfiguration *scene = [UISceneConfiguration configurationWithName:nil sessionRole:session.role];
  scene.delegateClass = Scene.class;
  return scene;
}
@end

int main(int argc, char *argv[]) {
  @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(App.class)); }
}
