"use client";

import {
  RiDeleteBinLine,
  RiLoader4Line,
} from "@remixicon/react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import {
  PickerEmpty,
  PickerGroup,
  PickerItem,
  PickerList,
  PickerSection,
  PickerSkeleton,
  ProductPicker,
} from "@/components/product-picker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { CartItem as CartItemComponent } from "@/app/[locale]/pos/components/cart-item";
import { PaymentSection } from "@/app/[locale]/pos/components/payment-section";
import { PaymentDateField } from "@/components/payment-date-field";
import { todayBusinessDate } from "@/lib/day-book/payment-date";
import { FILTER_NO_PRODUCT_LINE } from "@/lib/product-taxonomy";
import type { EmbeddedPosState } from "./use-embedded-pos";

type EmbeddedPosPanelProps = {
  pos: EmbeddedPosState;
};

export function EmbeddedPosPanel({ pos }: EmbeddedPosPanelProps) {
  const t = useTranslations("appointments");
  const tPos = useTranslations();
  const [showAddPaymentForm, setShowAddPaymentForm] = useState(false);

  const {
    rightPanelMode,
    setRightPanelMode,
    setIsPanelOpen,
    clientDisplayName,
    cart,
    removeFromCart,
    updateQuantity,
    updatePrice,
    updateDiscount,
    handleAddProductToCart,
    handleAddServiceToCart,
    editingPriceIndex,
    setEditingPriceIndex,
    editingDiscountIndex,
    setEditingDiscountIndex,
    priceInputWidths,
    setPriceInputWidths,
    discountInputWidths,
    setDiscountInputWidths,
    priceSpanRefs,
    discountSpanRefs,
    selectedPaymentMethod,
    setSelectedPaymentMethod,
    splitPayments,
    setSplitPayments,
    handleCompleteSale,
    handleProcessPayment,
    handleSimulatePayment,
    companyReaderId,
    processing,
    showProcessButton,
    showSimulateButton,
    getSubtotal,
    getTax,
    getDiscount,
    getTotal,
    cartLength,
    selectedOrderDetail,
    orderPayments,
    isLoadingOrderPayments,
    isSavingOrderPayment,
    isDeletingOrder,
    deletingPaymentId,
    pendingDeleteTarget,
    setPendingDeleteTarget,
    editingPaymentId,
    setEditingPaymentId,
    editingPaymentAmount,
    setEditingPaymentAmount,
    newPaymentMethod,
    setNewPaymentMethod,
    newPaymentAmount,
    setNewPaymentAmount,
    newPaymentDate,
    setNewPaymentDate,
    checkoutPaymentDate,
    setCheckoutPaymentDate,
    timeZone,
    locationId,
    handleEditOrderPayment,
    handleSaveOrderPayment,
    handleDeleteOrder,
    handleDeleteOrderPayment,
    getOrderPaymentsTotalPaid,
    getRemainingPreview,
    editingPaymentInputRef,
    showInlineProductPicker,
    setShowInlineProductPicker,
    productSearchQuery,
    setProductSearchQuery,
    productSearchInputRef,
    inlinePickerContainerRef,
    pickerGroups,
    pickerRecentProducts,
    loadingItems,
    fetchItems,
    collapsedPickerLineKeys,
    setCollapsedPickerLineKeys,
    collapsedPickerTreatmentKeys,
    setCollapsedPickerTreatmentKeys,
    pickerTreatmentGroups,
    resetOrderPaymentForm,
  } = pos;

  const focusProductSearch = () => {
    requestAnimationFrame(() => {
      productSearchInputRef.current?.focus();
    });
  };

  const renderProduct = (p: (typeof pickerRecentProducts)[number]) => {
    const hasPrice =
      p.price_gross != null && Number.isFinite(p.price_gross);
    const grossPrice = hasPrice
      ? Math.round(p.price_gross! * 100) / 100
      : null;
    const stockQty = typeof p.available === "number" ? p.available : p.stock_qty || 0;
    return (
      <PickerItem
        key={p.id}
        title={p.name || t("sheet.unnamedProduct")}
        subtitle={p.sku || tPos("common.notAvailable")}
        onSelect={() => handleAddProductToCart(p)}
      >
        <div className="flex items-center gap-3 shrink-0">
          <div className="text-sm font-semibold text-primary tabular-nums">
            {grossPrice == null ? "—" : `€${grossPrice.toFixed(2)}`}
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                stockQty <= 0 ? "bg-red-500" : stockQty <= 5 ? "bg-orange-500" : "bg-green-500",
              )}
            />
            <span className="text-xs text-muted-foreground tabular-nums">{stockQty}</span>
          </div>
        </div>
      </PickerItem>
    );
  };

  return (
    <>
      <div className="w-[384px] flex-shrink-0 border-l border-gray-200 bg-gray-50 flex flex-col h-full min-h-0 overflow-hidden">
        {rightPanelMode === "cart" ? (
          <>
            <ProductPicker
              ref={inlinePickerContainerRef}
              inputRef={productSearchInputRef}
              className="h-20 border-b border-gray-200 bg-white px-6"
              placeholder={t("sheet.inlinePicker.searchPlaceholder")}
              addLabel={t("sheet.actions.addItems")}
              query={productSearchQuery}
              onQueryChange={(query, isCleared) => {
                setProductSearchQuery(query);
                if (isCleared) focusProductSearch();
              }}
              isOpen={showInlineProductPicker}
              onToggle={() => {
                setShowInlineProductPicker((prev) => !prev);
                fetchItems();
                focusProductSearch();
              }}
              onInputFocus={() => {
                fetchItems();
              }}
            >
              {loadingItems ? (
                <PickerSkeleton />
              ) : pickerGroups.length === 0 && pickerTreatmentGroups.length === 0 ? (
                <PickerEmpty>{t("sheet.inlinePicker.noResults")}</PickerEmpty>
              ) : (
                <PickerList>
                  {pickerGroups.length > 0 && (
                    <>
                      <div className="px-3 py-2 text-xs font-semibold text-muted-foreground bg-white sticky top-0 z-[1] border-b">
                        {t("sheet.addItemsDialog.products")}
                      </div>
                      {!productSearchQuery.trim() && pickerRecentProducts.length > 0 && (
                        <PickerSection title={t("sheet.inlinePicker.recent")}>
                          {pickerRecentProducts.map(renderProduct)}
                        </PickerSection>
                      )}
                      {pickerGroups.map((group) => (
                        <PickerGroup
                          key={group.lineKey}
                          title={group.title}
                          count={group.count}
                          isOpen={!collapsedPickerLineKeys[group.lineKey]}
                          onToggle={() => {
                            setCollapsedPickerLineKeys((prev) => ({
                              ...prev,
                              [group.lineKey]: !prev[group.lineKey],
                            }));
                          }}
                        >
                          {group.items.map(renderProduct)}
                        </PickerGroup>
                      ))}
                    </>
                  )}

                  {pickerTreatmentGroups.length > 0 && (
                    <>
                      <div className="px-3 py-2 text-xs font-semibold text-muted-foreground bg-white sticky top-0 z-[1] border-b border-t">
                        {t("sheet.addItemsDialog.treatments")}
                      </div>
                      {pickerTreatmentGroups.map((group) => (
                        <PickerGroup
                          key={group.serviceKey}
                          title={group.title}
                          count={group.count}
                          isOpen={!collapsedPickerTreatmentKeys[group.serviceKey]}
                          onToggle={() => {
                            setCollapsedPickerTreatmentKeys((prev) => ({
                              ...prev,
                              [group.serviceKey]: !prev[group.serviceKey],
                            }));
                          }}
                        >
                          {group.options.map((option) => (
                            <PickerItem
                              key={option.id}
                              title={option.name}
                              subtitle={
                                option.duration_in_minutes
                                  ? `${option.duration_in_minutes} min`
                                  : null
                              }
                              onSelect={() => handleAddServiceToCart(group.service, option)}
                            >
                              <div className="text-sm font-semibold text-primary tabular-nums shrink-0">
                                €{(Math.round((option.price || 0) * 100) / 100).toFixed(2)}
                              </div>
                            </PickerItem>
                          ))}
                        </PickerGroup>
                      ))}
                    </>
                  )}
                </PickerList>
              )}
            </ProductPicker>

            <div className="flex-1 overflow-y-auto overscroll-y-contain touch-pan-y p-4 sm:p-6 space-y-4 min-h-0 pb-4">
              {cart.length === 0 ? (
                <div className="flex items-center justify-center text-gray-500 h-full">
                  <div className="text-center">
                    <div className="text-6xl mb-4">🛒</div>
                    <p className="text-lg">{tPos("pos.cartEmpty")}</p>
                  </div>
                </div>
              ) : (
                cart.map((item, index) => (
                  <CartItemComponent
                    key={`${item.id}-${item.serviceVariantId || "product"}-${index}`}
                    item={item}
                    index={index}
                    onUpdateQuantity={updateQuantity}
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
                    appointmentClient={clientDisplayName}
                  />
                ))
              )}
            </div>

            <div className="flex-shrink-0 p-6 border-t bg-white space-y-4">
              <PaymentSection
                selectedPaymentMethod={selectedPaymentMethod}
                onPaymentMethodChange={setSelectedPaymentMethod}
                splitPayments={splitPayments}
                onSplitPaymentsChange={setSplitPayments}
                enableSplitPayments
                onCompleteSale={handleCompleteSale}
                onProcessPayment={handleProcessPayment}
                onSimulatePayment={handleSimulatePayment}
                terminalAvailable={!!companyReaderId}
                processing={processing}
                showProcessButton={showProcessButton}
                showSimulateButton={showSimulateButton}
                getSubtotal={getSubtotal}
                getTax={getTax}
                getDiscount={getDiscount}
                getTotal={getTotal}
                cartLength={cartLength}
                paymentDate={checkoutPaymentDate}
                onPaymentDateChange={setCheckoutPaymentDate}
                timeZone={timeZone}
                locationId={locationId}
              />
            </div>
          </>
        ) : (
          <>
            <div className="flex h-20 flex-shrink-0 items-center border-b border-gray-200 bg-white px-6">
              <div className="flex w-full items-center justify-between">
                <h2 className="text-sm font-semibold text-gray-700">
                  {selectedOrderDetail?.order_number
                    ? selectedOrderDetail.order_number
                    : t("orderPanel.title")}
                </h2>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:bg-red-50 hover:text-red-700"
                    onClick={() => setPendingDeleteTarget({ type: "order" })}
                    disabled={isDeletingOrder}
                    title={t("orderPanel.actions.deleteOrder")}
                    aria-label={t("orderPanel.actions.deleteOrder")}
                  >
                    {isDeletingOrder ? (
                      <RiLoader4Line size={14} className="animate-spin" />
                    ) : (
                      <RiDeleteBinLine size={14} />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRightPanelMode("cart");
                      setIsPanelOpen(false);
                      setShowAddPaymentForm(false);
                      resetOrderPaymentForm();
                    }}
                  >
                    {t("orderPanel.actions.close")}
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-y-contain touch-pan-y p-4 sm:p-6 space-y-4 min-h-0 pb-4">
              {selectedOrderDetail && (
                <>
                  {(() => {
                    const remainingPreview = getRemainingPreview();
                    const remainingClass =
                      remainingPreview < 0
                        ? "text-red-600"
                        : remainingPreview === 0
                          ? "text-green-600"
                          : "text-yellow-600";
                    return (
                      <div className="rounded-md border p-3 bg-gray-50">
                        <div className="flex justify-between text-sm">
                          <span>{t("orderPanel.summary.total")}</span>
                          <span className="font-medium">
                            €{(selectedOrderDetail.total_amount || 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between text-sm mt-1">
                          <span>{t("orderPanel.summary.paid")}</span>
                          <span className="font-medium">
                            €{getOrderPaymentsTotalPaid().toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between text-sm mt-1">
                          <span>{t("orderPanel.summary.remaining")}</span>
                          <span className={cn("font-medium", remainingClass)}>
                            €{remainingPreview.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold">{t("orderPanel.itemsTitle")}</h4>
                    {selectedOrderDetail.items.length === 0 ? (
                      <div className="text-xs text-muted-foreground">
                        {tPos("orders.noItems")}
                      </div>
                    ) : (
                      <div className="space-y-1 rounded-md border p-2 overflow-x-hidden">
                        {selectedOrderDetail.items.map((item, idx) => {
                          const fallbackItemLabel =
                            selectedOrderDetail.fallback_item_labels?.[idx] ||
                            selectedOrderDetail.fallback_item_labels?.[0] ||
                            null;
                          const itemName =
                            fallbackItemLabel &&
                            !item.product?.name &&
                            !item.service?.name &&
                            !item.service_variant?.name
                              ? fallbackItemLabel
                              : item.product?.name ||
                                (item.service?.name && item.service_variant?.name
                                  ? `${item.service.name} - ${item.service_variant.name}`
                                  : item.service_variant?.service?.name &&
                                      item.service_variant?.name
                                    ? `${item.service_variant.service.name} - ${item.service_variant.name}`
                                    : item.service?.name ||
                                      item.service_variant?.name) ||
                                fallbackItemLabel ||
                                tPos("common.unknown");
                          const quantity = item.quantity || 1;
                          const discountAmount = item.discount_amount || 0;
                          const total =
                            item.total || (item.unit_price || 0) * quantity;
                          return (
                            <div key={item.id || idx}>
                              <div className="text-xs flex items-center justify-between">
                                <span className="min-w-0 break-words pr-2">
                                  {quantity}x {itemName}
                                </span>
                                <span className="font-medium">€{total.toFixed(2)}</span>
                              </div>
                              {discountAmount > 0 && (
                                <div className="text-[11px] text-green-700 flex items-center justify-between pl-4">
                                  <span>{tPos("pos.discount")}</span>
                                  <span>-€{discountAmount.toFixed(2)}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold">{t("orderPanel.paymentsTitle")}</h4>
                      {!showAddPaymentForm ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-xs text-muted-foreground"
                          onClick={() => {
                            setNewPaymentDate(todayBusinessDate(timeZone));
                            setShowAddPaymentForm(true);
                          }}
                        >
                          <PlusIcon size={12} className="mr-1" />
                          {t("orderPanel.addPayment")}
                        </Button>
                      ) : null}
                    </div>
                    {isLoadingOrderPayments ? (
                      <div className="py-4 flex justify-center">
                        <RiLoader4Line className="animate-spin text-gray-400" />
                      </div>
                    ) : orderPayments.length === 0 ? (
                      <div className="text-xs text-muted-foreground">
                        {t("orderPanel.noPayments")}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {orderPayments.map((payment) => (
                          <div
                            key={payment.id}
                            className="rounded-md border p-2 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-medium">
                                {payment.payment_method
                                  ? tPos(
                                      `pos.paymentMethods.${
                                        payment.payment_method === "bank_transfer"
                                          ? "bankTransfer"
                                          : payment.payment_method
                                      }`,
                                    )
                                  : tPos("common.notAvailable")}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {payment.paid_at || payment.created_at
                                  ? new Date(payment.paid_at || payment.created_at || "").toLocaleString()
                                  : ""}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {editingPaymentId === payment.id ? (
                                <input
                                  ref={editingPaymentInputRef}
                                  type="text"
                                  inputMode="decimal"
                                  value={editingPaymentAmount}
                                  onChange={(e) => setEditingPaymentAmount(e.target.value)}
                                  className="h-8 w-28 text-right text-sm font-medium px-2 py-1 rounded border border-primary/20 bg-background focus:outline-none focus:ring-0"
                                  onFocus={(e) => e.target.select()}
                                  onClick={(e) => (e.target as HTMLInputElement).select()}
                                  autoFocus
                                />
                              ) : payment.locked_at ? (
                                <span className="text-sm font-semibold">
                                  €{(payment.amount_gross || 0).toFixed(2)}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="text-sm font-semibold hover:underline"
                                  onClick={() => handleEditOrderPayment(payment)}
                                >
                                  €{(payment.amount_gross || 0).toFixed(2)}
                                </button>
                              )}
                              {payment.locked_at ? null : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:bg-red-50 hover:text-red-700"
                                onClick={() =>
                                  setPendingDeleteTarget({
                                    type: "payment",
                                    paymentId: payment.id,
                                  })
                                }
                                disabled={deletingPaymentId === payment.id}
                                title={t("orderPanel.actions.deletePayment")}
                                aria-label={t("orderPanel.actions.deletePayment")}
                              >
                                {deletingPaymentId === payment.id ? (
                                  <RiLoader4Line size={14} className="animate-spin" />
                                ) : (
                                  <RiDeleteBinLine size={14} />
                                )}
                              </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {showAddPaymentForm ? (
                  <div className="space-y-3 rounded-md border p-3">
                    <h4 className="text-sm font-semibold">{t("orderPanel.addPayment")}</h4>
                    <PaymentDateField
                      id="embedded-payment-date"
                      value={newPaymentDate || todayBusinessDate(timeZone)}
                      onChange={setNewPaymentDate}
                      timeZone={timeZone}
                      locationId={locationId}
                      disabled={isSavingOrderPayment}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label>{t("orderPanel.fields.method")}</Label>
                        <Select
                          value={newPaymentMethod}
                          onValueChange={(value) =>
                            setNewPaymentMethod(
                              value as
                                | "cash"
                                | "card"
                                | "invoice"
                                | "bank_transfer"
                                | "terminal",
                            )
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="cash">{tPos("pos.paymentMethods.cash")}</SelectItem>
                            <SelectItem value="card">{tPos("pos.paymentMethods.card")}</SelectItem>
                            <SelectItem value="invoice">
                              {tPos("pos.paymentMethods.invoice")}
                            </SelectItem>
                            <SelectItem value="bank_transfer">
                              {tPos("pos.paymentMethods.bankTransfer")}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label>{t("orderPanel.fields.amount")}</Label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={newPaymentAmount}
                          onChange={(e) => setNewPaymentAmount(e.target.value)}
                          onFocus={(e) => e.target.select()}
                          onClick={(e) => (e.target as HTMLInputElement).select()}
                          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none md:text-sm"
                        />
                      </div>
                    </div>
                  </div>
                  ) : null}
                </>
              )}
            </div>

            <div className="flex h-20 flex-shrink-0 items-center border-t border-gray-200 bg-white px-6">
              <div className="flex w-full justify-end gap-2">
                {editingPaymentId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setEditingPaymentId(null);
                      setEditingPaymentAmount("");
                    }}
                  >
                    {t("orderPanel.actions.cancelEdit")}
                  </Button>
                )}
                {showAddPaymentForm || editingPaymentId ? (
                <Button
                  type="button"
                  onClick={() => {
                    void handleSaveOrderPayment().then((saved) => {
                      if (saved) setShowAddPaymentForm(false);
                    });
                  }}
                  disabled={isSavingOrderPayment}
                  className="min-w-[10.5rem] justify-center"
                >
                  {isSavingOrderPayment
                    ? t("orderPanel.actions.saving")
                    : t("orderPanel.actions.savePayment")}
                </Button>
                ) : null}
              </div>
            </div>
          </>
        )}
      </div>

      <AlertDialog
        open={pendingDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDeleteTarget?.type === "order"
                ? t("orderPanel.actions.deleteOrder")
                : t("orderPanel.actions.deletePayment")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDeleteTarget?.type === "order"
                ? t("orderPanel.confirm.deleteOrder")
                : t("orderPanel.confirm.deletePayment")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tPos("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                const target = pendingDeleteTarget;
                setPendingDeleteTarget(null);
                if (!target) return;
                if (target.type === "order") {
                  await handleDeleteOrder();
                  return;
                }
                await handleDeleteOrderPayment(target.paymentId);
              }}
            >
              {tPos("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
