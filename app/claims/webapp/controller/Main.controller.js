sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/FilterType",
    "claims/model/formatter"
], (Controller, JSONModel, MessageBox, Filter, FilterOperator, FilterType, formatter) => {
    "use strict";

    const SEARCH_FIELDS = ["caseId", "companyName", "salesOrder", "carrierNumber"];
    const isPhoto = (f) => /^EV_0[1-6]$/.test(f.slot) && /^image\//.test(f.mimeType || "");
    /** S/4 value helps whose texts the tile shows. */
    const VALUE_HELPS = ["ClaimReasons", "IssueTimings", "Resolutions", "ProductLocations", "Plants", "Carriers"];
    /** A decision typed in the detail dialog when the session ended: kept for one reload. */
    const RESPOND_DRAFT = "claims.respondDraft";
    const storage = {
        get() { try { return JSON.parse(sessionStorage.getItem(RESPOND_DRAFT) || "null"); } catch (e) { return null; } },
        set(value) { try { sessionStorage.setItem(RESPOND_DRAFT, JSON.stringify(value)); } catch (e) { /* private mode: nothing kept */ } },
        clear() { try { sessionStorage.removeItem(RESPOND_DRAFT); } catch (e) { /* nothing kept */ } }
    };

    return Controller.extend("claims.controller.Main", {
        formatter,

        onInit() {
            const view = this.getView();
            view.setModel(new JSONModel({ total: 0, today: new Date(), hasDates: false }), "view");
            view.setModel(new JSONModel({ groups: [], photos: [], count: 0, index: 0, zoom: false, loading: false }), "files");
            view.setModel(new JSONModel({ decision: "", amount: "", reason: "" }), "respond");
            view.setModel(new JSONModel({}), "vh");
            // Every OData read, also the list and the detail: an ended session gets one sign-in dialog, not an error strip.
            this.getOwnerComponent().getModel().attachDataReceived((event) => {
                const err = event.getParameter("error");
                if (err && this.isSessionEnd(err)) {this.sessionEnded();}
            });
            const kept = storage.get();
            if (kept) {this.showMessage(this.text("respondKept", [kept.caseId]), "Information");}
            this.loadValueHelps();
        },

        // Texts of the S/4 value helps, as code -> name per list, read once.
        async loadValueHelps() {
            const model = this.getOwnerComponent().getModel();
            const vh = this.getView().getModel("vh");
            try {
                await Promise.all(VALUE_HELPS.map(async (name) => {
                    const contexts = await model.bindList(`/${name}`, null, [], [], { $select: "code,name" }).requestContexts(0, 500);
                    vh.setProperty(`/${name}`, Object.fromEntries(contexts.map((c) => [c.getProperty("code"), c.getProperty("name")])));
                }));
            } catch (err) {
                this.showError(err);
            }
        },

        text(key, args) {
            return this.getOwnerComponent().getModel("i18n").getResourceBundle().getText(key, args);
        },

        items() {
            return this.byId("table").getBinding("items");
        },

        countText(total) {
            return this.text("claimsCount", [total || 0]);
        },

        caseTitle(caseId) {
            return this.text("caseTitle", [caseId || ""]);
        },

        showMessage(text, type) {
            const strip = this.byId("msg");
            strip.setText(text);
            strip.setType(type || "Error");
            strip.setVisible(true);
        },

        showError(err) {
            if (this.isSessionEnd(err)) {
                this.sessionEnded();
                return;
            }
            this.showMessage(err?.message || String(err), "Error");
        },

        // The app router answers 401 when the login session ended, or the sign-in page (HTML) instead of JSON.
        isSessionEnd(err) {
            const message = String(err?.message || "");
            return err?.status === 401 || /\b401\b/.test(message) || /Expected 'OData-Version' header|<html|Unexpected token '?<|is not valid JSON/i.test(message);
        },

        // One dialog, the open dialogs closed, a typed decision kept. Sign in reloads the page: the app router signs in again.
        sessionEnded() {
            if (this.sessionEndShown) {return;}
            this.sessionEndShown = true;
            const respond = this.getView().getModel("respond").getData();
            const caseId = this.detail?.isOpen() && this.detail.getBindingContext()?.getProperty("caseId");
            if (caseId && (respond.decision || respond.reason.trim() || String(respond.amount).trim())) {storage.set({ caseId, ...respond });}
            this.viewer?.close();
            this.detail?.close();
            this.byId("msg").setVisible(false);
            MessageBox.warning(this.text("sessionEnded"), {
                title: this.text("sessionEndedTitle"),
                actions: [this.text("signIn")],
                emphasizedAction: this.text("signIn"),
                onClose: () => window.location.reload()
            });
        },

        // Status, submitted date and search replace the application filters.
        applyFilters() {
            const filters = [];
            const dates = this.submittedRange();
            if (dates) {filters.push(new Filter("submittedAt", FilterOperator.BT, dates.from, dates.to));}
            this.getView().getModel("view").setProperty("/hasDates", Boolean(dates));
            const status = this.byId("statusFilter").getSelectedKey();
            if (status === "open") {filters.push(new Filter("status", FilterOperator.NE, "04"));}
            else if (status !== "all") {filters.push(new Filter("status", FilterOperator.EQ, status));}
            const query = this.byId("search").getValue().trim();
            if (query) {
                filters.push(new Filter({
                    filters: SEARCH_FIELDS.map((path) => new Filter({ path, operator: FilterOperator.Contains, value1: query, caseSensitive: false })),
                    and: false
                }));
            }
            this.items().filter(filters.length ? new Filter({ filters, and: true }) : [], FilterType.Application);
        },

        onFilter() {
            this.applyFilters();
        },

        // A typed date that does not parse: keep the old filter and mark the field.
        onDateChange(event) {
            const valid = event.getParameter("valid") !== false;
            event.getSource().setValueState(valid ? "None" : "Error");
            event.getSource().setValueStateText(valid ? "" : this.text("dateInvalid"));
            if (valid) {this.applyFilters();}
        },

        // The x next to the picker: all dates again, in one click.
        onDateClear() {
            const picker = this.byId("dateFilter");
            picker.setValue("").setValueState("None");
            this.applyFilters();
            picker.focus();
        },

        // The picked days as UTC timestamps: S/4 keeps the submitted day at UTC midnight.
        // One picked day (no end date) filters that day only. No dates: null.
        submittedRange() {
            const picker = this.byId("dateFilter");
            const start = picker.getDateValue();
            if (!start) {return null;}
            const end = picker.getSecondDateValue() || start;
            const utc = (d, h, m, s) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), h, m, s)).toISOString();
            return { from: utc(start, 0, 0, 0), to: utc(end, 23, 59, 59) };
        },

        onSearch() {
            this.applyFilters();
        },

        onRefresh() {
            this.byId("msg").setVisible(false);
            this.items().refresh();
        },

        onUpdateFinished(event) {
            this.getView().getModel("view").setProperty("/total", event.getParameter("total"));
        },

        async setStatus(context, status) {
            try {
                await context.setProperty("status", status);
                this.items().refresh();
            } catch (err) {
                context.getBinding().resetChanges();
                this.showError(err);
            }
        },

        // Asks before a change that goes to S/4. Resolves true on the action button.
        confirm(message, actionText, warning) {
            return new Promise((resolve) => {
                const show = warning ? MessageBox.warning : MessageBox.confirm;
                show(message, {
                    title: this.text("confirmTitle"),
                    actions: [actionText, MessageBox.Action.CANCEL],
                    emphasizedAction: actionText,
                    onClose: (action) => resolve(action === actionText)
                });
            });
        },

        async onReview(event) {
            const context = event.getSource().getBindingContext();
            if (await this.confirm(this.text("confirmReview", [context.getProperty("caseId")]), this.text("confirmActReview"))) {
                this.setStatus(context, "02");
            }
        },

        // Close cannot be undone in the tile. Without a decision the text says so.
        async onClose(event) {
            const context = event.getSource().getBindingContext();
            const key = context.getProperty("status") === "03" ? "confirmClose" : "confirmCloseNoDecision";
            if (await this.confirm(this.text(key, [context.getProperty("caseId")]), this.text("confirmActClose"), true)) {
                this.setStatus(context, "04");
            }
        },

        // Detail dialog. Files come from ClaimFiles of the same case, with the SmartInspect reports (slot EV_SI) that S/4 adds.
        async onOpen(event) {
            const context = event.getSource().getBindingContext();
            this.detail ??= await this.loadFragment({ name: "claims.view.Detail" });
            this.getView().getModel("files").setData({ groups: [], photos: [], count: 0, index: 0, zoom: false, loading: false });
            // A decision kept when the session ended comes back for its own claim, once.
            const kept = storage.get();
            const own = kept?.caseId === context.getProperty("caseId");
            this.getView().getModel("respond").setData(own ? { decision: kept.decision, amount: kept.amount, reason: kept.reason } : { decision: "", amount: "", reason: "" });
            if (own) {
                storage.clear();
                this.byId("msg").setVisible(false);
            }
            this.setValueStates();
            this.detail.bindElement(context.getPath());
            this.detail.open();
            try {
                const files = this.getView().getModel().bindList("/ClaimFiles", null, [], [new Filter("caseId", FilterOperator.EQ, context.getProperty("caseId"))], { $orderby: "categoryId,imageSeq" });
                const contexts = await files.requestContexts(0, 100);
                this.setFiles(contexts.map((c) => c.getObject()));
            } catch (err) {
                this.showError(err);
            }
        },

        setFiles(files) {
            const base = this.getView().getModel().getServiceUrl();
            const groups = [];
            const photos = [];
            for (const f of files) {
                let group = groups.find((g) => g.slot === f.slot);
                if (!group) {
                    group = { slot: f.slot, title: f.category || f.slot, photos: [], docs: [] }; // category text from S/4
                    groups.push(group);
                }
                const key = `caseId='${encodeURIComponent(f.caseId)}',categoryId='${f.categoryId}',imageSeq='${f.imageSeq}'`;
                const item = {
                    ID: `${f.categoryId}-${f.imageSeq}`,
                    slot: f.slot,
                    title: group.title,
                    fileName: f.fileName,
                    info: this.text("fileInfo", [f.fileName]),
                    url: `${base}ClaimFiles(${key})/content`
                };
                if (isPhoto(f)) {
                    item.index = photos.length;
                    photos.push(item);
                    group.photos.push(item);
                } else {
                    group.docs.push(item);
                }
            }
            groups.sort((a, b) => a.slot.localeCompare(b.slot));
            this.getView().getModel("files").setData({ groups, photos, count: files.length, index: 0, zoom: false, loading: false });
        },

        setValueStates(decision, reason) {
            const state = (missing) => (missing ? "Error" : "None");
            const text = this.text("required");
            this.byId("decision")?.setValueState(state(decision)).setValueStateText(text);
            this.byId("decisionReason")?.setValueState(state(reason)).setValueStateText(text);
        },

        onDecisionInput() {
            this.setValueStates();
        },

        async onRespond() {
            const context = this.detail.getBindingContext();
            const { decision, amount, reason } = this.getView().getModel("respond").getData();
            if (!decision || !reason.trim()) {
                this.setValueStates(!decision, !reason.trim());
                return;
            }
            const hasAmount = String(amount).trim() !== "";
            const amountText = hasAmount ? `${Number(amount).toFixed(2)} ${context.getProperty("currency") || "USD"}` : "-";
            const message = this.text("confirmRespond", [context.getProperty("caseId"), this.text(`code.${decision}`), amountText]);
            if (!(await this.confirm(message, this.text("markResponded")))) {return;}
            const action = this.getView().getModel().bindContext("ClaimsService.respond(...)", context);
            action.setParameter("decision", decision);
            action.setParameter("decisionAmount", hasAmount ? Number(amount) : null);
            action.setParameter("decisionCurrency", hasAmount ? context.getProperty("currency") || "USD" : null);
            action.setParameter("decisionReason", reason.trim());
            this.detail.setBusy(true);
            try {
                await action.invoke();
                this.detail.close();
                this.items().refresh();
            } catch (err) {
                this.showError(err);
            } finally {
                this.detail.setBusy(false);
            }
        },

        onDetailClose() {
            this.detail.close();
        },

        onDetailAfterClose() {
            this.setValueStates();
        },

        // Photo viewer over the detail dialog.
        onThumb(event) {
            this.showPhoto(event.getSource().getBindingContext("files").getProperty("index"));
        },

        async showPhoto(index) {
            const files = this.getView().getModel("files");
            const photos = files.getProperty("/photos");
            const photo = photos[index];
            if (!photo) {return;}
            const changed = files.getProperty("/current/ID") !== photo.ID;
            files.setProperty("/index", index);
            files.setProperty("/zoom", false);
            files.setProperty("/loading", changed);
            files.setProperty("/meta", this.text("viewerMeta", [index + 1, photos.length]));
            files.setProperty("/current", photo);
            if (!this.viewer) {
                this.viewer = await this.loadFragment({ name: "claims.view.Viewer" });
                this.viewer.attachBrowserEvent("keydown", (e) => {
                    if (e.key === "ArrowLeft") {this.onPrev();}
                    else if (e.key === "ArrowRight") {this.onNext();}
                });
            }
            this.applyZoom();
            if (!this.viewer.isOpen()) {this.viewer.open();}
        },

        onViewerLoad() {
            this.getView().getModel("files").setProperty("/loading", false);
        },

        onViewerError() {
            const files = this.getView().getModel("files");
            files.setProperty("/loading", false);
            files.setProperty("/meta", `${files.getProperty("/meta")}. ${this.text("viewerError")}`);
        },

        onPrev() {
            this.showPhoto(this.getView().getModel("files").getProperty("/index") - 1);
        },

        onNext() {
            this.showPhoto(this.getView().getModel("files").getProperty("/index") + 1);
        },

        onZoom() {
            const files = this.getView().getModel("files");
            if (files.getProperty("/loading")) {return;}
            files.setProperty("/zoom", !files.getProperty("/zoom"));
            this.applyZoom();
        },

        applyZoom() {
            const zoom = this.getView().getModel("files").getProperty("/zoom");
            const img = this.byId("viewerImg");
            img?.toggleStyleClass("claimsViewerFull", zoom).toggleStyleClass("claimsViewerFit", !zoom);
        },

        onDownload() {
            const photo = this.getView().getModel("files").getProperty("/current");
            if (!photo) {return;}
            const link = document.createElement("a");
            link.href = photo.url;
            link.download = photo.fileName || "photo";
            document.body.appendChild(link);
            link.click();
            link.remove();
        },

        onViewerClose() {
            this.viewer.close();
        },

        onViewerAfterClose() {
            this.getView().getModel("files").setProperty("/current", null);
        }
    });
});
