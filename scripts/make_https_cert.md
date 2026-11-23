# Optional: HTTPS for the phone

Plain `http://` over Wi-Fi works for everything except **installing the PWA** and the **screen wake lock**, which browsers only allow on secure origins.
To enable them, create a certificate and put `cert.pem` + `key.pem` in NOVA's data folder (`%APPDATA%\NOVA`). NOVA Host then serves HTTPS automatically.

With [mkcert](https://github.com/FiloSottile/mkcert) (installs a local CA you trust on the phone):

    mkcert -install
    mkcert -cert-file cert.pem -key-file key.pem 192.168.1.23 localhost

(use your laptop's LAN IP). The phone must also trust mkcert's root CA, or you must accept the browser warning.
