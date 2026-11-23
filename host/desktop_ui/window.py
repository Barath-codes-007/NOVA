"""NOVA Host window (tkinter, ships with Python). The laptop owner's control panel.

Everything here is owner-only by construction: it talks to HostState directly, not over the network.
"""
import time
import tkinter as tk
import webbrowser
from tkinter import messagebox, ttk

from host.desktop_ui import startup

BG, PANEL, TEXT, MUTED, ACC, BAD = "#0a0c10", "#12161d", "#e7ebf2", "#8a94a6", "#22d3ee", "#f87171"


class HostWindow:
    def __init__(self, state, url: str, stop_cb):
        self.state, self.url, self.stop_cb = state, url, stop_cb
        self.root = tk.Tk()
        self.root.title("NOVA Host")
        self.root.configure(bg=BG)
        self.root.geometry("460x640")
        self.root.minsize(420, 560)
        self.root.protocol("WM_DELETE_WINDOW", self.stop)
        style = ttk.Style(self.root)
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure("TButton", padding=8)
        style.configure("Treeview", background=PANEL, fieldbackground=PANEL, foreground=TEXT, rowheight=26, borderwidth=0)
        style.configure("Treeview.Heading", background=BG, foreground=MUTED)
        self._asked = set()
        self._build()
        self._tick()

    def _label(self, parent, text, size=10, color=TEXT, bold=False, **kw):
        return tk.Label(parent, text=text, bg=kw.pop("bg", BG), fg=color, font=("Segoe UI", size, "bold" if bold else "normal"), **kw)

    def _build(self):
        r = self.root
        self._label(r, "NOVA", 22, ACC, True).pack(pady=(14, 0))
        self._label(r, "Your Phone. Your Controls. Your Laptop.", 9, MUTED).pack()
        self.status = self._label(r, "", 10)
        self.status.pack(pady=(10, 0))
        self._label(r, "Open on your phone (same Wi-Fi):", 9, MUTED).pack(pady=(8, 0))
        link = tk.Entry(r, justify="center", bg=PANEL, fg=ACC, relief="flat", font=("Consolas", 12), readonlybackground=PANEL)
        link.insert(0, self.url)
        link.configure(state="readonly")
        link.pack(padx=24, pady=4, fill="x")

        box = tk.Frame(r, bg=PANEL)
        box.pack(padx=20, pady=12, fill="x")
        self._label(box, "PAIRING CODE", 8, MUTED, bg=PANEL).pack(pady=(8, 0))
        self.code = self._label(box, "— — — — — —", 28, TEXT, True, bg=PANEL)
        self.code.pack()
        self.code_note = self._label(box, "Pairing is closed", 9, MUTED, bg=PANEL)
        self.code_note.pack()
        row = tk.Frame(box, bg=PANEL)
        row.pack(pady=8)
        ttk.Button(row, text="New pairing code", command=self.new_code).pack(side="left", padx=4)
        ttk.Button(row, text="Close pairing", command=lambda: self.state.pairing.cancel()).pack(side="left", padx=4)

        self._label(r, "Connections", 9, MUTED).pack(anchor="w", padx=22)
        cx = tk.Frame(r, bg=PANEL)
        cx.pack(padx=20, pady=(0, 8), fill="x")
        self.ble_var = tk.BooleanVar(value=self.state.settings.bluetooth_enabled)
        tk.Checkbutton(cx, text="Bluetooth", variable=self.ble_var, command=self.toggle_ble, bg=PANEL, fg=TEXT, selectcolor=BG, activebackground=PANEL, activeforeground=TEXT).grid(row=0, column=0, sticky="w", padx=6)
        self.ble_note = self._label(cx, "", 9, MUTED, bg=PANEL)
        self.ble_note.grid(row=0, column=1, sticky="w")
        self.net_var = tk.BooleanVar(value=self.state.settings.internet_enabled)
        tk.Checkbutton(cx, text="Internet", variable=self.net_var, command=self.toggle_net, bg=PANEL, fg=TEXT, selectcolor=BG, activebackground=PANEL, activeforeground=TEXT).grid(row=1, column=0, sticky="w", padx=6)
        self.net_url = tk.Entry(cx, bg=BG, fg=TEXT, insertbackground=TEXT, relief="flat")
        self.net_url.insert(0, self.state.settings.internet_url)
        self.net_url.grid(row=1, column=1, sticky="ew", padx=4, pady=2)
        cx.columnconfigure(1, weight=1)
        self.net_note = self._label(cx, "", 9, MUTED, bg=PANEL)
        self.net_note.grid(row=2, column=0, columnspan=2, sticky="w", padx=6)

        self._label(r, "Devices", 9, MUTED).pack(anchor="w", padx=22)
        self.tree = ttk.Treeview(r, columns=("name", "state"), show="headings", height=6)
        self.tree.heading("name", text="Device")
        self.tree.heading("state", text="Status")
        self.tree.column("state", width=110, anchor="center")
        self.tree.pack(padx=20, fill="x")
        ttk.Button(r, text="Revoke selected device", command=self.revoke).pack(pady=6)

        self.pause_btn = tk.Button(r, text="", command=self.toggle_input, bg=PANEL, fg=TEXT, relief="flat", font=("Segoe UI", 11, "bold"), pady=10)
        self.pause_btn.pack(padx=20, pady=6, fill="x")
        row2 = tk.Frame(r, bg=BG)
        row2.pack(pady=4)
        ttk.Button(row2, text="Open Studio in browser", command=lambda: webbrowser.open(self.url.replace(self.url.split("//")[1].split(":")[0], "127.0.0.1"))).pack(side="left", padx=4)
        self.auto = tk.BooleanVar(value=startup.is_enabled())
        cb = tk.Checkbutton(row2, text="Start with Windows", variable=self.auto, command=self.toggle_startup, bg=BG, fg=TEXT, selectcolor=PANEL, activebackground=BG, activeforeground=TEXT)
        cb.pack(side="left", padx=8)
        if not startup.supported():
            cb.configure(state="disabled")
        tk.Button(r, text="STOP NOVA", command=self.stop, bg=BAD, fg="#0a0c10", relief="flat", font=("Segoe UI", 11, "bold"), pady=10).pack(padx=20, pady=(8, 14), fill="x")

    def new_code(self):
        self.state.pairing.new_code()

    def revoke(self):
        sel = self.tree.selection()
        if not sel:
            return
        dev_id = sel[0]
        if messagebox.askyesno("Revoke device", "Disconnect and remove this device?"):
            self.state.revoke_device(dev_id)

    def toggle_ble(self):
        self.state.update_settings({"bluetooth_enabled": self.ble_var.get()})

    def toggle_net(self):
        try:
            self.state.update_settings({"internet_url": self.net_url.get().strip(), "internet_enabled": self.net_var.get()})
        except Exception as e:  # noqa: BLE001 - validation error (bad URL)
            messagebox.showerror("Internet", str(e))
            self.net_var.set(False)

    def _ask_approvals(self):
        for item in list(self.state.pending_approvals):
            if item["id"] not in self._asked:
                self._asked.add(item["id"])
                self.root.lift()
                self.state.resolve_approval(item["id"], messagebox.askyesno("Allow connection?", item["text"], icon="warning"))

    def toggle_input(self):
        self.state.set_input_enabled(not self.state.input_enabled)

    def toggle_startup(self):
        try:
            startup.set_enabled(self.auto.get())
        except OSError as e:
            messagebox.showerror("Start with Windows", str(e))
            self.auto.set(startup.is_enabled())

    def stop(self):
        self.state.shutdown()        # release every held key/button first
        try:
            self.stop_cb()
        finally:
            self.root.destroy()

    def _tick(self):
        s = self.state
        n = len(s.connections.conns)
        self.status.configure(text=f"● Running — {n} phone{'s' if n != 1 else ''} connected", fg="#34d399")
        code, left = s.pairing.current()
        self.code.configure(text=(code[:4] + "-" + code[4:]) if code else "— — — —", fg=ACC if code else MUTED)
        self.code_note.configure(text=f"Expires in {left}s — enter it once on your phone" if code else "Pairing is closed. Click “New pairing code”.")
        live = {c["device_id"] for c in s.connections.snapshot()}
        want = {d.id: d for d in s.sessions.list() if not d.revoked and not d.is_local}
        for iid in self.tree.get_children():
            if iid not in want:
                self.tree.delete(iid)
        for did, d in want.items():
            vals = (d.name, "online" if did in live else "paired")
            if self.tree.exists(did):
                self.tree.item(did, values=vals)
            else:
                self.tree.insert("", "end", iid=did, values=vals)
        st = s.services.status()
        self.ble_note.configure(text=("advertising — open NOVA on your phone" if st["bluetooth"]["running"] else st["bluetooth"]["note"] if s.settings.bluetooth_enabled else "off"))
        net = st["internet"]
        self.net_note.configure(text=(f"Code {net['code'][:4]}-{net['code'][4:]} · {net['status']}" if net["code"] else net["status"]) if net["enabled"] else "off")
        self._ask_approvals()
        self.pause_btn.configure(text="INPUT ENABLED — click to pause all input" if s.input_enabled else "INPUT PAUSED — click to resume",
                                 bg=PANEL if s.input_enabled else BAD, fg=TEXT if s.input_enabled else "#0a0c10")
        self.root.after(1000, self._tick)

    def run(self):
        self.root.mainloop()
