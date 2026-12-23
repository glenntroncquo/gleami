import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { NEW_PRODUCT, ProductForm } from '@/components/product-form';
import { useModalHeader } from '@/components/ui';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { createProduct } from '@/lib/api/products';

export default function NewProductScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { companyId } = useAuth();
  const { locationId } = useLocation();
  const { barcode, fromStockScan } = useLocalSearchParams<{ barcode?: string; fromStockScan?: string }>();
  const modalHeader = useModalHeader();

  return (
    <>
      <Stack.Screen options={modalHeader} />
      <ProductForm
        isNew
        // What was scanned is booked as stock afterwards, so asking for it here would count it twice.
        askOpeningStock={fromStockScan !== '1'}
        title={t('products.addNew')}
        initial={{ ...NEW_PRODUCT, barcode: barcode?.trim() || null }}
        onSubmit={async (values) => {
          if (!companyId) throw new Error('No company');
          const product = await createProduct(companyId, { ...values, description: null }, locationId);
          if (fromStockScan === '1') router.back();
          else router.replace({ pathname: '/products/[id]', params: { id: product.id } });
        }}
      />
    </>
  );
}
