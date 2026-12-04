set -e
cd /downloads/jakhnoon/apk
API="${1:-http://10.0.2.2:8090}"
VERSION="${2:-2.1.0}"
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
AJ="$SDK/platforms/android-34/android.jar"

rm -rf assets build; mkdir -p assets/shared build/classes build/dex
cp ../web/customer/app.js ../web/customer/style.css assets/
cp ../web/shared/api.js ../web/shared/base.css ../web/shared/call.js assets/shared/
cp ../web/shared/logo-192.png ../web/shared/logo-32.png assets/shared/
sed 's|/shared/|shared/|g' ../web/shared/call.html > assets/call.html
cat > assets/index.html <<HTML
<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1a56db">
<title>جخنون</title>
<script>window.__JK_API = "$API";</script>
<link rel="icon" type="image/png" href="shared/logo-32.png">
<link rel="stylesheet" href="shared/base.css">
<link rel="stylesheet" href="style.css">
</head>
<body>
<div class="app" id="root"></div>
<script src="shared/api.js"></script>
<script src="app.js"></script>
</body>
</html>
HTML

"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/base.apk -I "$AJ" --manifest AndroidManifest.xml -A assets build/res.zip
javac -source 8 -target 8 -classpath "$AJ" -d build/classes src/com/jakhnoon/app/MainActivity.java
"$BT/d8" --lib "$AJ" --min-api 23 --output build/dex build/classes/com/jakhnoon/app/*.class
cd build && cp base.apk unsigned.apk && zip -q unsigned.apk -j dex/classes.dex && cd ..
"$BT/zipalign" -f 4 build/unsigned.apk build/aligned.apk
if [ ! -f keystore.jks ]; then
  keytool -genkeypair -keystore keystore.jks -alias jakhnoon -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass jakhnoon -keypass jakhnoon -dname "CN=Jakhnoon, O=Jakhnoon, C=SD" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks keystore.jks --ks-pass pass:jakhnoon --key-pass pass:jakhnoon --out /downloads/jakhnoon/jakhnoon-${VERSION}.apk build/aligned.apk
"$BT/apksigner" verify /downloads/jakhnoon/jakhnoon-${VERSION}.apk | head -3
ls -la /downloads/jakhnoon/jakhnoon-${VERSION}.apk
