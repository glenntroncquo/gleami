import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';

import { FormSkeleton } from '@/components/content-skeletons';
import { ProductForm, type ProductFormValues } from '@/components/product-form';
import { ErrorBanner, FormScreen, useModalHeader } from '@/components/ui';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import {
  deleteProduct,
  fetchDefaultVariant,
  fetchLocationReorder,
  fetchProduct,
  updateLocationReorder,
  updateProduct,
} from '@/lib/api/products';

type Loaded = { values: ProductFormValues; description: string | null; variantId: string | null };

export default function EditProductScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId } = useAuth();
  const { locationId } = useLocation();
  const modalHeader = useModalHeader();

  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!id) return;
    let active = true;
    (async () => {
      const [product, variant] = await Promise.all([fetchProduct(id), fetchDefaultVariant(id)]);
      if (!product) throw new Error('Product not found');
      const reorder = variant && locationId ? await fetchLocationReorder(variant.id, locationId) : { reorderPoint: null, reorderQty: null };
      if (!active) return;
      setLoaded({
        description: product.description,
        variantId: variant?.id ?? null,
        values: {
          name: product.name ?? '',
          sku: product.sku,
          barcode: product.barcode,
          costPrice: product.cost_price,
          priceGross: product.price_gross,
          vatRate: product.vat_rate ?? 21,
          active: product.active ?? true,
          productCategoryId: product.product_category_id,
          productLineId: product.product_line_id,
          kind: product.kind === 'professional' || product.kind === 'both' ? product.kind : 'retail',
          unitOfMeasure: variant?.unit_of_measure === 'piece' || variant?.unit_of_measure === 'g' ? variant.unit_of_measure : 'ml',
          contentSize: variant?.content_size ?? null,
          ...reorder,
        },
      });
    })().catch(() => {
      if (active) setError(t('products.failedToLoad'));
    });
    return () => {
      active = false;
    };
  }, [id, locationId, t]);

  const confirmDelete = () => {
    Alert.alert(t('products.deleteConfirmTitle'), t('products.deleteConfirmMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteProduct(id);
            router.dismissTo('/products');
          } catch {
            Alert.alert(t('products.failedToDelete'));
          }
        },
      },
    ]);
  };

  return (
    <>
      <Stack.Screen options={modalHeader} />
      {loaded ? (
        <ProductForm
          title={t('products.edit')}
          initial={loaded.values}
          onDelete={confirmDelete}
          onSubmit={async ({ reorderPoint, reorderQty, stockQty: _stockQty, ...fields }) => {
            // The description is not shown here, but it must survive an edit.
            await updateProduct(id, { ...fields, description: loaded.description });
            if (loaded.variantId && locationId && companyId) {
              await updateLocationReorder({ variantId: loaded.variantId, locationId, companyId, reorderPoint, reorderQty });
            }
            router.back();
          }}
        />
      ) : (
        <FormScreen closable title={t('products.edit')}>
          {error ? <ErrorBanner message={error} /> : <FormSkeleton />}
        </FormScreen>
      )}
    </>
  );
}
