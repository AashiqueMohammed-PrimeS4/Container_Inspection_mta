sap.ui.define(["sap/ui/core/format/DateFormat", "sap/ui/core/format/NumberFormat"], (DateFormat, NumberFormat) => {
    "use strict";

    const dayFormat = DateFormat.getDateInstance({ style: "medium", UTC: true });
    const stampFormat = DateFormat.getDateTimeInstance({ style: "medium" });
    const STATES = { "01": "Information", "02": "Warning", "03": "Success", "04": "None" }; // S/4 status codes
    const isEmpty = (v) => v === null || v === undefined || v === "";
    const REASON_OTHER = "11"; // VH_ClaimReasonSet code of "Other"
    const moneyFormat = NumberFormat.getCurrencyInstance({ showMeasure: false }); // decimals of the currency: AED 2, KWD 3, JPY 0
    const plainMoney = NumberFormat.getFloatInstance({ minFractionDigits: 2, maxFractionDigits: 2 });

    // S/4 sends 0.00 and no currency for an empty value, so 0 shows a dash too.
    function money(v, currency) {
        if (isEmpty(v) || !Number(v)) {return "-";}
        return currency ? `${moneyFormat.format(Number(v), currency)} ${currency}` : plainMoney.format(Number(v));
    }

    // Referenced as .formatter.x in the views.
    function text(controller, key, args) {
        const bundle = controller?.getOwnerComponent?.()?.getModel("i18n")?.getResourceBundle();
        return bundle?.getText(key, args, true) ?? undefined;
    }

    return {
        dash(v) {
            return isEmpty(v) ? "-" : String(v);
        },

        // S/4 sends dates as timestamps at UTC midnight: format the day in UTC.
        day(v) {
            return isEmpty(v) ? "-" : dayFormat.format(new Date(String(v).length === 10 ? `${v}T00:00:00Z` : v));
        },

        stamp(v) {
            return isEmpty(v) ? "-" : stampFormat.format(new Date(v));
        },

        // S/4 flags are "X" or "", form fields are booleans.
        yesNo(v) {
            if (v === true || v === "X") {return text(this, "yes") ?? "Yes";}
            if (v === false || v === "") {return text(this, "no") ?? "No";}
            return "-";
        },

        quantity(v, unit) {
            return isEmpty(v) ? "-" : `${Math.trunc(Number(v))} ${unit || ""}`.trim();
        },

        value: money,

        amount: money,

        soItem(salesOrder, lineItem, delivery) {
            if (salesOrder) {return lineItem ? `${salesOrder} / ${lineItem}` : salesOrder;}
            if (delivery) {return text(this, "deliveryPrefix", [delivery]) ?? `Dlv ${delivery}`;}
            return "-";
        },

        list(v) {
            return isEmpty(v) ? "-" : String(v).split(",").map((s) => s.trim()).filter(Boolean).join(", ");
        },

        statusText(v) {
            return isEmpty(v) ? "-" : text(this, `status.${v}`) ?? v;
        },

        statusState(v) {
            return STATES[v] || "None";
        },

        code(v) {
            return isEmpty(v) ? "-" : text(this, `code.${v}`) ?? v;
        },

        // Text of an S/4 value help code. names: code -> name from the vh model. Unknown codes show as they are.
        listText(v, names) {
            return isEmpty(v) ? "-" : names?.[v] ?? v;
        },

        // List column: the customer's own words when the reason is other.
        reason(v, other, names) {
            if (v === REASON_OTHER) {return other || (names?.[v] ?? v);}
            return isEmpty(v) ? "-" : names?.[v] ?? v;
        },

        reasonDetail(v, other, names) {
            if (v === REASON_OTHER) {return text(this, "reasonOtherText", [other || ""]) ?? `Other: ${other || ""}`;}
            return isEmpty(v) ? "-" : names?.[v] ?? v;
        },

        amountLabel(currency) {
            return text(this, "amountLabel", [currency || "USD"]) ?? `Amount (${currency || "USD"})`;
        }
    };
});
