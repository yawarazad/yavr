# Security

Please report a security problem privately. On GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for it.

Tell us the version from `yavr --version`, your system, the smallest program or steps that show the problem, and what somebody could do with it.

Only the newest version gets fixes. [Outside code](spec/outside-code.md) lists what YAVR includes and how we follow its security reports. YAVR runs the programs you give it with your own rights and does not lock them in, so run only code that you trust. Problems that matter most are ones where YAVR does something the program or the command did not ask for, such as writing another file, running a package's code during installation, or accepting a changed package or download.
