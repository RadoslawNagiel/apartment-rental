export type CriterionStatus = 'included' | 'excluded' | 'unknown';

export interface ApartmentCriterion {
  readonly id: string;
  readonly name: string;
}

export interface ApartmentOffer {
  readonly id: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly rentPrice: number;
  readonly description: string;
  readonly areaSquareMeters: number;
  readonly offerUrl: string;
  readonly createdAt: string;
  readonly criterionStatuses: Readonly<Record<string, CriterionStatus>>;
}

export interface NewApartmentOffer {
  readonly latitude: number;
  readonly longitude: number;
  readonly rentPrice: number;
  readonly description: string;
  readonly areaSquareMeters: number;
  readonly offerUrl: string;
  readonly criterionStatuses: Readonly<Record<string, CriterionStatus>>;
}
