"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AppSidebar } from "@/components/app-sidebar";
import { SidebarInset } from "@/components/ui/sidebar";
import { ProtectedRoute } from "@/components/protected-route";
import { useCompanyId, useLocationId } from "@/lib/company-util";
import {
  usePOSData,
  useCart,
  useAppointmentSelection,
  usePaymentProcessing,
  POSHeader,
  CategoryNavigation,
  ProductGrid,
  ServiceGrid,
  AppointmentGrid,
  CartDrawer,
  CartSidebar,
  CartSummaryBar,
  type Category,
} from "./components";
import type { PaymentMethod, SplitPayment } from "./components/payment-section";
import {
  decideStockAdd,
  fetchOversellPolicy,
  findVariantByCode,
  productAvailable,
  useBarcodeWedge,
  type OversellPolicy,
} from "@/lib/inventory";

export default function POSPage() {
  const t = useTranslations();

  const categories: Category[] = [
    { id: "appointments", name: t("pos.categories.appointments"), icon: "📅" },
    { id: "products", name: t("pos.categories.products"), icon: "🛍️" },
    { id: "treatments", name: t("pos.categories.treatments"), icon: "💆" },
  ];
  const companyId = useCompanyId();
  const locationId = useLocationId();

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] =
    useState<string>("appointments");
  const [isCartExpanded, setIsCartExpanded] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] =
    useState<PaymentMethod>("bank_transfer");
  const [splitPayments, setSplitPayments] = useState<SplitPayment[]>([
    { id: "payment-1", method: "bank_transfer", amount: 0 },
  ]);
  const [editingPriceIndex, setEditingPriceIndex] = useState<number | null>(
    null
  );
  const [editingDiscountIndex, setEditingDiscountIndex] = useState<
    number | null
  >(null);
  const [priceInputWidths, setPriceInputWidths] = useState<
    Record<number, number>
  >({});
  const [discountInputWidths, setDiscountInputWidths] = useState<
    Record<number, number>
  >({});
  const [oversellPolicy, setOversellPolicy] = useState<OversellPolicy>("warn");
  const priceSpanRefs = useRef<Map<number, HTMLSpanElement>>(new Map());
  const discountSpanRefs = useRef<Map<number, HTMLSpanElement>>(new Map());

  // Fetch data
  const { products, services, appointments, companyReaderId, loading } =
    usePOSData(companyId, locationId);

  useEffect(() => {
    if (!companyId) return;
    void fetchOversellPolicy(companyId).then(setOversellPolicy);
  }, [companyId]);

  // Cart management
  const {
    cart,
    setCart,
    addToCart,
    removeFromCart,
    updateQuantity,
    updatePrice,
    updateDiscount,
    clearCart,
    getSubtotal,
    getTax,
    getDiscount,
    getTotal,
  } = useCart();

  // Appointment selection - SIMPLE STATE
  const [selectedAppointmentIds, setSelectedAppointmentIds] = useState<
    string[]
  >([]);

  // Sync cart when appointments are selected/deselected
  useAppointmentSelection(appointments, selectedAppointmentIds, cart, setCart);

  // Track removed appointments for UI (appointments are refetched on mount)
  const [removedAppointmentIds, setRemovedAppointmentIds] = useState<string[]>(
    []
  );

  const handleAppointmentsRemoved = (appointmentIds: string[]) => {
    setRemovedAppointmentIds((prev) => [...prev, ...appointmentIds]);
  };

  // Filter out removed appointments
  const visibleAppointments = appointments.filter(
    (apt) => !removedAppointmentIds.includes(apt.id)
  );

  // Payment processing
  const {
    processing,
    showProcessButton,
    showSimulateButton,
    completeSale,
    handleProcessPayment,
    handleSimulatePayment,
    paymentDate,
    setPaymentDate,
    timeZone,
  } = usePaymentProcessing(
    companyId,
    locationId,
    companyReaderId,
    cart,
    selectedAppointmentIds,
    appointments,
    clearCart,
    setSelectedAppointmentIds,
    handleAppointmentsRemoved
  );

  // Toggle appointment selection - SIMPLE AND DIRECT
  const handleAppointmentToggle = (appointmentId: string) => {
    setSelectedAppointmentIds((prev) => {
      // Make sure we have an array
      const current = Array.isArray(prev) ? prev : [];

      // Check if already selected
      const index = current.indexOf(appointmentId);

      if (index >= 0) {
        // Remove it - create new array without this ID
        const newArray = current.filter((id) => id !== appointmentId);
        return newArray;
      } else {
        // Add it - create new array with this ID added
        const newArray = [...current, appointmentId];
        return newArray;
      }
    });
  };

  const handleAddProductToCart = (product: (typeof products)[0]) => {
    const available = productAvailable(product);
    const existing = cart.find(
      (item) => item.id === product.id && item.type === "product",
    );
    const nextQty = (existing?.quantity || 0) + 1;
    const decision = decideStockAdd(nextQty, available, oversellPolicy);
    if (decision.warn) {
      toast.warning(
        t("pos.stockExceeded", { available, name: product.name || "" }),
      );
    }
    if (!decision.allowed) return;
    addToCart(product, "product");
  };

  const handleUpdateQuantity = (index: number, newQuantity: number) => {
    const item = cart[index];
    if (item?.type === "product") {
      const available = item.stockQty ?? 0;
      const decision = decideStockAdd(newQuantity, available, oversellPolicy);
      if (decision.warn) {
        toast.warning(
          t("pos.stockExceeded", { available, name: item.name }),
        );
      }
      if (!decision.allowed) return;
    }
    updateQuantity(index, newQuantity);
  };

  const handleBarcodeScan = useCallback(
    async (code: string) => {
      if (!companyId) return;
      const variant = await findVariantByCode(companyId, code);
      if (!variant) {
        toast.error(t("pos.barcodeNotFound"));
        return;
      }
      const product = products.find((row) => row.id === variant.product_id);
      if (!product) {
        toast.error(t("pos.barcodeNotFound"));
        return;
      }
      handleAddProductToCart(product);
    },
    // handleAddProductToCart closes over cart/policy; listing products is enough for lookup
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [companyId, products, cart, oversellPolicy, t],
  );

  useBarcodeWedge(handleBarcodeScan, !loading);

  const handleAddServiceToCart = (
    service: (typeof services)[0],
    serviceVariant: (typeof services)[0]["service_variants"][0]
  ) => {
    addToCart(service, "service", serviceVariant);
  };

  const handleCompleteSale = () => {
    completeSale(splitPayments);
  };

  const cartTotal = getTotal();
  const previousCartTotalRef = useRef<number | null>(null);

  useEffect(() => {
    if (previousCartTotalRef.current === null) {
      previousCartTotalRef.current = cartTotal;
      return;
    }

    const totalChanged =
      Math.abs(previousCartTotalRef.current - cartTotal) > 0.0001;
    previousCartTotalRef.current = cartTotal;
    if (!totalChanged) return;

    setSplitPayments((prev) => {
      if (prev.length !== 1) return prev;
      const current = prev[0];
      if (!current) return prev;
      if (Math.abs((current.amount || 0) - cartTotal) < 0.0001) return prev;
      return [{ ...current, amount: cartTotal }];
    });
  }, [cartTotal]);

  if (loading) {
    return (
      <ProtectedRoute>
        <AppSidebar />
        <SidebarInset>
          <div className="flex flex-1 flex-col gap-6 p-6">
            <div className="flex justify-between items-center">
              <div>
                <h1 className="text-3xl font-bold">{t("pos.title")}</h1>
                <p className="text-muted-foreground">{t("pos.description")}</p>
              </div>
            </div>
            <div className="flex items-center justify-center h-64">
              <div className="text-muted-foreground">{t("common.loading")}</div>
            </div>
          </div>
        </SidebarInset>
      </ProtectedRoute>
    );
  }

  return (
    <ProtectedRoute>
      <AppSidebar />
      <SidebarInset className="h-svh overflow-hidden lg:h-[calc(100svh-1rem)]">
        <div className="flex flex-1 flex-col h-full pb-20 lg:pb-0">
          <div className="flex flex-col lg:flex-row flex-1 overflow-hidden min-h-0">
            {/* Left Column - header + filters + scrollable content */}
            <div className="w-full lg:w-[calc(100%-24.5rem)] min-h-0 flex flex-col">
              <POSHeader
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                companyId={companyId}
              />

              <CategoryNavigation
                categories={categories}
                selectedCategory={selectedCategory}
                onCategoryChange={setSelectedCategory}
              />

              <div className="flex-1 p-4 sm:p-6 overflow-y-auto min-h-0 lg:pr-0">
                {selectedCategory === "products" && (
                  <ProductGrid
                    products={products}
                    searchQuery={searchQuery}
                    onAddToCart={handleAddProductToCart}
                  />
                )}

                {selectedCategory === "treatments" && (
                  <ServiceGrid
                    services={services}
                    searchQuery={searchQuery}
                    onAddToCart={handleAddServiceToCart}
                  />
                )}

                {selectedCategory === "appointments" && (
                  <AppointmentGrid
                    appointments={visibleAppointments}
                    selectedAppointmentIds={selectedAppointmentIds}
                    onAppointmentToggle={handleAppointmentToggle}
                  />
                )}
              </div>
            </div>

            {/* Mobile Cart Drawer */}
            <CartDrawer
              isOpen={isCartExpanded}
              onOpenChange={setIsCartExpanded}
              cart={cart}
              clearCart={clearCart}
              onUpdateQuantity={handleUpdateQuantity}
              onUpdatePrice={updatePrice}
              onUpdateDiscount={updateDiscount}
              onRemove={removeFromCart}
              editingPriceIndex={editingPriceIndex}
              editingDiscountIndex={editingDiscountIndex}
              priceInputWidths={priceInputWidths}
              discountInputWidths={discountInputWidths}
              priceSpanRefs={priceSpanRefs}
              discountSpanRefs={discountSpanRefs}
              setEditingPriceIndex={setEditingPriceIndex}
              setEditingDiscountIndex={setEditingDiscountIndex}
              setPriceInputWidths={setPriceInputWidths}
              setDiscountInputWidths={setDiscountInputWidths}
              selectedPaymentMethod={selectedPaymentMethod}
              onPaymentMethodChange={setSelectedPaymentMethod}
              splitPayments={splitPayments}
              onSplitPaymentsChange={setSplitPayments}
              onCompleteSale={handleCompleteSale}
              onProcessPayment={handleProcessPayment}
              onSimulatePayment={handleSimulatePayment}
              terminalAvailable={!!companyReaderId}
              processing={processing}
              showProcessButton={showProcessButton}
              showSimulateButton={showSimulateButton}
              appointments={visibleAppointments}
              getSubtotal={getSubtotal}
              getTax={getTax}
              getDiscount={getDiscount}
              getTotal={getTotal}
              paymentDate={paymentDate}
              onPaymentDateChange={setPaymentDate}
              timeZone={timeZone}
              locationId={locationId}
            />

            {/* Desktop Cart Sidebar */}
            <CartSidebar
              cart={cart}
              clearCart={clearCart}
              onUpdateQuantity={handleUpdateQuantity}
              onUpdatePrice={updatePrice}
              onUpdateDiscount={updateDiscount}
              onRemove={removeFromCart}
              editingPriceIndex={editingPriceIndex}
              editingDiscountIndex={editingDiscountIndex}
              priceInputWidths={priceInputWidths}
              discountInputWidths={discountInputWidths}
              priceSpanRefs={priceSpanRefs}
              discountSpanRefs={discountSpanRefs}
              setEditingPriceIndex={setEditingPriceIndex}
              setEditingDiscountIndex={setEditingDiscountIndex}
              setPriceInputWidths={setPriceInputWidths}
              setDiscountInputWidths={setDiscountInputWidths}
              selectedPaymentMethod={selectedPaymentMethod}
              onPaymentMethodChange={setSelectedPaymentMethod}
              splitPayments={splitPayments}
              onSplitPaymentsChange={setSplitPayments}
              onCompleteSale={handleCompleteSale}
              onProcessPayment={handleProcessPayment}
              onSimulatePayment={handleSimulatePayment}
              terminalAvailable={!!companyReaderId}
              processing={processing}
              showProcessButton={showProcessButton}
              showSimulateButton={showSimulateButton}
              appointments={visibleAppointments}
              getSubtotal={getSubtotal}
              getTax={getTax}
              getDiscount={getDiscount}
              getTotal={getTotal}
              paymentDate={paymentDate}
              onPaymentDateChange={setPaymentDate}
              timeZone={timeZone}
              locationId={locationId}
            />
          </div>

          {/* Persistent Cart Summary Bar - Mobile Only */}
          <div className="lg:hidden fixed inset-x-0 z-40 border-t bg-white shadow-lg bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0">
            <CartSummaryBar
              cartLength={cart.length}
              getSubtotal={getSubtotal}
              getTotal={getTotal}
              onOpenCart={() => setIsCartExpanded(true)}
            />
          </div>
        </div>
      </SidebarInset>
    </ProtectedRoute>
  );
}
