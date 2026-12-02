import os
import sys
import threading
from tkinter import filedialog
import customtkinter as ctk
from core import Translator, translate_pdf

BASE = os.path.dirname(sys.executable if getattr(sys, "frozen", False) else os.path.abspath(__file__))
MODEL_DIR = os.path.join(BASE, "model")
NAMES = {"de": "Almanca", "tr": "Türkçe"}

ACCENT, ACCENT_HOVER = "#2563EB", "#1D4ED8"
BG, CARD, BORDER, MUTED, TEXT = "#F4F6FA", "#FFFFFF", "#DCE1EA", "#6B7280", "#111827"


def out_path(src, tgt):
    """Kaynağın yanına kaydet; varsa üstüne yazma."""
    stem, n = os.path.splitext(src)[0] + f"_{tgt.upper()}", 1
    path = stem + ".pdf"
    while os.path.exists(path):
        n += 1
        path = f"{stem} ({n}).pdf"
    return path


class App(ctk.CTk):
    def __init__(self):
        super().__init__(fg_color=BG)
        self.title("PDF Çevirmen")
        self.geometry("560x460")
        self.minsize(560, 460)
        self.translator = None
        self.src_path = None
        self.result = None
        self.src, self.tgt = "de", "tr"
        f = lambda size, w="normal": ctk.CTkFont(size=size, weight=w)

        ctk.CTkLabel(self, text="PDF Çevirmen", font=f(20, "bold"), text_color=TEXT).pack(
            anchor="w", padx=28, pady=(22, 14))

        # dil çubuğu
        bar = ctk.CTkFrame(self, fg_color=CARD, corner_radius=12, border_width=1, border_color=BORDER)
        bar.pack(fill="x", padx=28)
        bar.grid_columnconfigure((0, 2), weight=1)
        self.src_lbl = ctk.CTkLabel(bar, font=f(15, "bold"), text_color=TEXT)
        self.src_lbl.grid(row=0, column=0, pady=12)
        ctk.CTkButton(bar, text="⇄", width=40, height=34, corner_radius=17, font=f(18),
                      fg_color=BG, hover_color=BORDER, text_color=ACCENT,
                      command=self.swap).grid(row=0, column=1)
        self.tgt_lbl = ctk.CTkLabel(bar, font=f(15, "bold"), text_color=TEXT)
        self.tgt_lbl.grid(row=0, column=2)

        # dosya alanı (tıkla seç)
        self.zone = ctk.CTkFrame(self, fg_color=CARD, corner_radius=12, border_width=2,
                                 border_color=BORDER, cursor="hand2")
        self.zone.pack(fill="both", expand=True, padx=28, pady=14)
        self.icon = ctk.CTkLabel(self.zone, text="📄", font=f(40))
        self.icon.pack(pady=(34, 4))
        self.file_lbl = ctk.CTkLabel(self.zone, text="PDF seçmek için tıklayın", font=f(15, "bold"),
                                     text_color=TEXT)
        self.file_lbl.pack()
        self.hint = ctk.CTkLabel(self.zone, text="Logo ve imzalar olduğu gibi kalır",
                                 font=f(12), text_color=MUTED)
        self.hint.pack(pady=(2, 0))
        for w in (self.zone, self.icon, self.file_lbl, self.hint):
            w.bind("<Button-1>", lambda e: self.pick())

        self.bar = ctk.CTkProgressBar(self.zone, height=6, progress_color=ACCENT, fg_color=BG)
        self.bar.set(0)

        # alt kısım
        bottom = ctk.CTkFrame(self, fg_color="transparent")
        bottom.pack(fill="x", padx=28, pady=(0, 22))
        self.status = ctk.CTkLabel(bottom, text="", font=f(12), text_color=MUTED)
        self.status.pack(side="left")
        self.go_btn = ctk.CTkButton(bottom, text="Çevir", width=130, height=40, corner_radius=10,
                                    font=f(14, "bold"), fg_color=ACCENT, hover_color=ACCENT_HOVER,
                                    text_color_disabled="#DBEAFE", state="disabled", command=self.start)
        self.go_btn.pack(side="right")
        self.open_btn = ctk.CTkButton(bottom, text="Dosyayı Aç", width=110, height=40, corner_radius=10,
                                      fg_color=CARD, hover_color=BG, text_color=ACCENT,
                                      border_width=1, border_color=BORDER,
                                      command=lambda: os.startfile(self.result))
        self.update_langs()

    def update_langs(self):
        self.src_lbl.configure(text=NAMES[self.src])
        self.tgt_lbl.configure(text=NAMES[self.tgt])

    def swap(self):
        self.src, self.tgt = self.tgt, self.src
        self.update_langs()

    def pick(self):
        if self.go_btn.cget("state") == "disabled" and self.src_path:
            return  # çeviri sürüyor
        path = filedialog.askopenfilename(filetypes=[("PDF", "*.pdf")])
        if path:
            self.src_path = path
            self.file_lbl.configure(text=os.path.basename(path))
            self.hint.configure(text="Başka dosya için tıklayın")
            self.zone.configure(border_color=ACCENT)
            self.go_btn.configure(state="normal")
            self.open_btn.pack_forget()
            self.say("")

    def start(self):
        self.go_btn.configure(state="disabled", text="Çevriliyor…")
        self.open_btn.pack_forget()
        self.bar.set(0)
        self.bar.pack(fill="x", padx=40, pady=(16, 0))
        threading.Thread(target=self.work, args=(out_path(self.src_path, self.tgt), self.src, self.tgt),
                         daemon=True).start()

    def work(self, out, src, tgt):
        ok = False
        try:
            if self.translator is None:
                self.say("Model yükleniyor…")
                self.translator = Translator(MODEL_DIR)
            translate_pdf(self.src_path, out, self.translator, src, tgt, self.progress)
            self.result, ok = out, True
            self.say("Bitti: " + os.path.basename(out))
        except Exception as e:  # kullanıcıya göster, uygulama çökmesin
            self.say(f"Hata: {e}")
        self.after(0, lambda: self.done(ok))

    def done(self, ok):
        self.go_btn.configure(state="normal", text="Çevir")
        self.bar.pack_forget()
        if ok:
            self.open_btn.pack(side="right", padx=(0, 8))

    def progress(self, i, n):
        self.after(0, lambda: (self.bar.set(i / n), self.status.configure(text=f"Sayfa {i}/{n}")))

    def say(self, text):
        self.after(0, lambda: self.status.configure(text=text))


if __name__ == "__main__":
    ctk.set_appearance_mode("light")
    App().mainloop()
