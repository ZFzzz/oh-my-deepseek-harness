final class Invoice {
    static long cents(int units, int unitPrice) {
        long quantity = units;
        return quantity * unitPrice;
    }
}
